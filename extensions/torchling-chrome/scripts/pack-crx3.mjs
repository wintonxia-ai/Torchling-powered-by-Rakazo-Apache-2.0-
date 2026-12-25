import crypto from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_EXTENSION_DIR = path.resolve(__dirname, "..");

const CRX3_MAGIC = Buffer.from("Cr24", "ascii");
const CRX3_SIGNED_DATA_PREFIX = Buffer.from("CRX3 SignedData\x00", "ascii");
const FIXED_DOS_TIME = 0x0000;
const FIXED_DOS_DATE = 0x5c21; // 2026-01-01

// Precomputed IEEE 802.3 CRC32 lookup table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function uint32LE(value) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(value >>> 0, 0);
  return buf;
}

export function encodeProtobufVarint(value) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid protobuf varint: ${value}`);
  }
  const bytes = [];
  let v = value;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

export function decodeProtobufVarint(buffer, startOffset) {
  let result = 0;
  let shift = 0;
  let offset = startOffset;
  while (offset < buffer.length) {
    const byte = buffer[offset];
    offset += 1;
    result += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: offset };
    }
    shift += 7;
    if (shift > 53) {
      throw new Error("Protobuf varint overflow");
    }
  }
  throw new Error("Truncated protobuf varint");
}

export function encodeProtobufBytes(fieldNumber, payload) {
  const tag = encodeProtobufVarint(fieldNumber * 8 + 2);
  const len = encodeProtobufVarint(payload.length);
  return Buffer.concat([tag, len, payload]);
}

export function parseProtobufLengthDelimitedFields(buffer) {
  const fields = [];
  let offset = 0;
  while (offset < buffer.length) {
    const tagInfo = decodeProtobufVarint(buffer, offset);
    offset = tagInfo.nextOffset;
    const wireType = tagInfo.value & 0x7;
    const fieldNumber = Math.floor(tagInfo.value / 8);
    if (wireType !== 2) {
      throw new Error(`Unexpected protobuf wire type ${wireType} on field ${fieldNumber}`);
    }
    const lenInfo = decodeProtobufVarint(buffer, offset);
    offset = lenInfo.nextOffset;
    const end = offset + lenInfo.value;
    if (end > buffer.length) {
      throw new Error(`Truncated protobuf bytes on field ${fieldNumber}`);
    }
    fields.push({ fieldNumber, value: buffer.subarray(offset, end) });
    offset = end;
  }
  return fields;
}

function collectFilesRecursive(rootDir, currentDir = rootDir, list = []) {
  const entries = readdirSync(currentDir);
  for (const name of entries) {
    const abs = path.join(currentDir, name);
    const stat = statSync(abs);
    if (stat.isDirectory()) {
      collectFilesRecursive(rootDir, abs, list);
    } else if (stat.isFile()) {
      const relPosix = path.relative(rootDir, abs).split(path.sep).join("/");
      list.push({ abs, relPosix });
    }
  }
  return list;
}

/**
 * Builds a deterministic ZIP archive (sorted POSIX paths + fixed DOS timestamp)
 * using only Node built-in zlib.
 */
export function createDeterministicZip(sourceDir) {
  const files = collectFilesRecursive(sourceDir).sort((a, b) =>
    a.relPosix < b.relPosix ? -1 : a.relPosix > b.relPosix ? 1 : 0,
  );

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const rawData = readFileSync(file.abs);
    const nameBuf = Buffer.from(file.relPosix, "utf8");
    const checksum = crc32(rawData);
    const deflated = deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : rawData;

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(FIXED_DOS_TIME, 10);
    localHeader.writeUInt16LE(FIXED_DOS_DATE, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(FIXED_DOS_TIME, 12);
    centralHeader.writeUInt16LE(FIXED_DOS_DATE, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

export function parseZipEntries(zipBuffer) {
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= 0; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("ZIP EOCD signature not found");
  }

  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  const entries = new Map();
  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    if (zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`Invalid central directory signature at ${cursor}`);
    }
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const localOffset = zipBuffer.readUInt32LE(cursor + 42);
    const name = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");

    if (zipBuffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Invalid local header signature for ${name}`);
    }
    const localNameLen = zipBuffer.readUInt16LE(localOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = zipBuffer.subarray(dataStart, dataStart + compressedSize);

    const data =
      method === 0
        ? Buffer.from(compressed)
        : method === 8
          ? inflateRawSync(compressed)
          : (() => {
              throw new Error(`Unsupported ZIP method ${method}`);
            })();

    if (data.length !== uncompressedSize) {
      throw new Error(`Uncompressed size mismatch for ${name}`);
    }
    if (crc32(data) !== expectedCrc) {
      throw new Error(`CRC32 mismatch for ${name}`);
    }
    entries.set(name, data);
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

export function deriveExtensionIdFromPublicKeyDer(pubKeyDer) {
  const crxId = crypto.createHash("sha256").update(pubKeyDer).digest().subarray(0, 16);
  let extensionId = "";
  for (const byte of crxId) {
    extensionId += String.fromCharCode(97 + ((byte >> 4) & 0x0f));
    extensionId += String.fromCharCode(97 + (byte & 0x0f));
  }
  return { crxId, extensionId };
}

export function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function generateUpdatesXml({ extensionId, version, crxUrl }) {
  const safeExtensionId = escapeXml(extensionId);
  const safeCrxUrl = escapeXml(crxUrl);
  const safeVersion = escapeXml(version);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">',
    `  <app appid="${safeExtensionId}">`,
    `    <updatecheck codebase="${safeCrxUrl}" version="${safeVersion}" />`,
    "  </app>",
    "</gupdate>",
    "",
  ].join("\n");
}

export function generateWindowsRegPolicy({ extensionId, updatesXmlUrl }) {
  const escapedUrl = updatesXmlUrl.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return [
    "Windows Registry Editor Version 5.00",
    "",
    "; Torchling Chrome MV3 Enterprise Force-Install Policy",
    "[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\ExtensionInstallForcelist]",
    `"1"="${extensionId};${escapedUrl}"`,
    "",
    `[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\ExtensionSettings\\${extensionId}]`,
    '"installation_mode"="force_installed"',
    `"update_url"="${escapedUrl}"`,
    "",
  ].join("\r\n");
}

export function generateMacosPlistPolicy({ extensionId, updatesXmlUrl }) {
  const safeExtensionId = escapeXml(extensionId);
  const safeUpdatesXmlUrl = escapeXml(updatesXmlUrl);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>ExtensionInstallForcelist</key>",
    "  <array>",
    `    <string>${safeExtensionId};${safeUpdatesXmlUrl}</string>`,
    "  </array>",
    "  <key>ExtensionSettings</key>",
    "  <dict>",
    `    <key>${safeExtensionId}</key>`,
    "    <dict>",
    "      <key>installation_mode</key>",
    "      <string>force_installed</string>",
    "      <key>update_url</key>",
    `      <string>${safeUpdatesXmlUrl}</string>`,
    "    </dict>",
    "  </dict>",
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

/**
 * Verifies a CRX3 buffer byte-for-byte: magic, version 3, CrxFileHeader protobuf,
 * crx_id match against SPKI DER, RSA-SHA256 signature, and ZIP contents/CRC32.
 */
export function verifyCrx3Buffer(crxBuffer) {
  if (crxBuffer.length < 12) {
    throw new Error("CRX3 buffer too short");
  }
  if (!crxBuffer.subarray(0, 4).equals(CRX3_MAGIC)) {
    throw new Error("Invalid CRX3 magic header");
  }
  const version = crxBuffer.readUInt32LE(4);
  if (version !== 3) {
    throw new Error(`Unsupported CRX version: ${version}`);
  }
  const headerLen = crxBuffer.readUInt32LE(8);
  const headerStart = 12;
  const headerEnd = headerStart + headerLen;
  if (headerEnd > crxBuffer.length) {
    throw new Error("Truncated CRX3 header");
  }

  const headerBuf = crxBuffer.subarray(headerStart, headerEnd);
  const zipBytes = crxBuffer.subarray(headerEnd);

  const headerFields = parseProtobufLengthDelimitedFields(headerBuf);
  const rsaProofField = headerFields.find((f) => f.fieldNumber === 2);
  const signedDataField = headerFields.find((f) => f.fieldNumber === 10000);
  if (!rsaProofField || !signedDataField) {
    throw new Error("CRX3 header missing sha256_with_rsa or signed_header_data");
  }

  const proofFields = parseProtobufLengthDelimitedFields(rsaProofField.value);
  const pubKeyField = proofFields.find((f) => f.fieldNumber === 1);
  const sigField = proofFields.find((f) => f.fieldNumber === 2);
  if (!pubKeyField || !sigField) {
    throw new Error("AsymmetricKeyProof missing public_key or signature");
  }

  const signedDataFields = parseProtobufLengthDelimitedFields(signedDataField.value);
  const crxIdField = signedDataFields.find((f) => f.fieldNumber === 1);
  if (crxIdField?.value.length !== 16) {
    throw new Error("SignedData missing valid 16-byte crx_id");
  }

  const { crxId: expectedCrxId, extensionId } = deriveExtensionIdFromPublicKeyDer(
    pubKeyField.value,
  );
  if (!crxIdField.value.equals(expectedCrxId)) {
    throw new Error("crx_id does not match SHA-256 of public_key SPKI DER");
  }

  const signingInput = Buffer.concat([
    CRX3_SIGNED_DATA_PREFIX,
    uint32LE(signedDataField.value.length),
    signedDataField.value,
    zipBytes,
  ]);
  const publicKey = crypto.createPublicKey({
    key: pubKeyField.value,
    format: "der",
    type: "spki",
  });
  const sigValid = crypto.verify("RSA-SHA256", signingInput, publicKey, sigField.value);
  if (!sigValid) {
    throw new Error("CRX3 RSA-SHA256 signature verification failed");
  }

  const zipEntries = parseZipEntries(zipBytes);
  return {
    version,
    headerLength: headerLen,
    extensionId,
    crxIdHex: expectedCrxId.toString("hex"),
    signatureValid: true,
    zipEntries,
  };
}

function loadPrivateKey({ privateKeyPem, keyPath }) {
  let pem = privateKeyPem;
  if (!pem && keyPath) {
    pem = readFileSync(path.resolve(keyPath), "utf8");
  }
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: offline CRX3 signing key injected at release time
  const envPrivateKeyPem = process.env.TORCHLING_CRX_PRIVATE_KEY_PEM;
  if (!pem && envPrivateKeyPem) {
    pem = envPrivateKeyPem.replace(/\\n/g, "\n");
  }
  if (!pem) {
    throw new Error(
      "Missing CRX3 signing private key. Pass --key <pemPath> or set TORCHLING_CRX_PRIVATE_KEY_PEM (never commit private keys to git).",
    );
  }
  const keyObj = crypto.createPrivateKey(pem);
  if (keyObj.asymmetricKeyType !== "rsa") {
    throw new Error(`CRX3 requires an RSA private key, received ${keyObj.asymmetricKeyType}`);
  }
  return keyObj;
}

export function packCrx3(options = {}) {
  const unpackedDir = path.resolve(
    options.unpackedDir ?? path.join(DEFAULT_EXTENSION_DIR, "dist", "unpacked"),
  );
  const outDir = path.resolve(options.outDir ?? path.join(DEFAULT_EXTENSION_DIR, "dist"));
  const updateBaseUrl = (
    options.updateBaseUrl ?? "https://intranet.torchling.example/extensions/torchling-chrome"
  ).replace(/\/+$/, "");

  const manifestPath = path.join(unpackedDir, "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error(
      `Unpacked extension manifest not found at ${manifestPath}. Run build.mjs first.`,
    );
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const version = manifest.version;

  const privateKey = loadPrivateKey({
    privateKeyPem: options.privateKeyPem,
    keyPath: options.keyPath,
  });
  const publicKey = crypto.createPublicKey(privateKey);
  const pubKeyDer = publicKey.export({ type: "spki", format: "der" });
  const { crxId, extensionId } = deriveExtensionIdFromPublicKeyDer(pubKeyDer);

  const zipBytes = createDeterministicZip(unpackedDir);
  const signedData = encodeProtobufBytes(1, crxId);
  const signingInput = Buffer.concat([
    CRX3_SIGNED_DATA_PREFIX,
    uint32LE(signedData.length),
    signedData,
    zipBytes,
  ]);
  const signature = crypto.sign("RSA-SHA256", signingInput, privateKey);

  const asymmetricKeyProof = Buffer.concat([
    encodeProtobufBytes(1, pubKeyDer),
    encodeProtobufBytes(2, signature),
  ]);
  const crxFileHeader = Buffer.concat([
    encodeProtobufBytes(2, asymmetricKeyProof),
    encodeProtobufBytes(10000, signedData),
  ]);

  const crxBuffer = Buffer.concat([
    CRX3_MAGIC,
    uint32LE(3),
    uint32LE(crxFileHeader.length),
    crxFileHeader,
    zipBytes,
  ]);

  mkdirSync(outDir, { recursive: true });

  const crxFileName = `torchling-chrome-v${version}.crx`;
  const crxPath = path.join(outDir, crxFileName);
  const updatesXmlPath = path.join(outDir, "updates.xml");
  const windowsRegPath = path.join(outDir, "enterprise-policy.windows.reg");
  const macosPlistPath = path.join(outDir, "enterprise-policy.macos.plist");
  const extensionIdPath = path.join(outDir, "extension-id.txt");

  const crxUrl = `${updateBaseUrl}/${crxFileName}`;
  const updatesXmlUrl = `${updateBaseUrl}/updates.xml`;

  writeFileSync(crxPath, crxBuffer);
  writeFileSync(updatesXmlPath, generateUpdatesXml({ extensionId, version, crxUrl }), "utf8");
  writeFileSync(windowsRegPath, generateWindowsRegPolicy({ extensionId, updatesXmlUrl }), "utf8");
  writeFileSync(macosPlistPath, generateMacosPlistPolicy({ extensionId, updatesXmlUrl }), "utf8");
  writeFileSync(extensionIdPath, `${extensionId}\n`, "utf8");

  return {
    version,
    extensionId,
    crxPath,
    updatesXmlPath,
    windowsRegPath,
    macosPlistPath,
    extensionIdPath,
    crxBytes: crxBuffer.length,
  };
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--unpacked" && argv[i + 1]) {
      opts.unpackedDir = argv[i + 1];
      i += 1;
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outDir = argv[i + 1];
      i += 1;
    } else if (arg === "--key" && argv[i + 1]) {
      opts.keyPath = argv[i + 1];
      i += 1;
    } else if (arg === "--update-base-url" && argv[i + 1]) {
      opts.updateBaseUrl = argv[i + 1];
      i += 1;
    }
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const opts = parseCliArgs(process.argv.slice(2));
  const result = packCrx3(opts);
  process.stdout.write(
    [
      `[torchling-chrome] Packed CRX3 v${result.version}`,
      `  extensionId : ${result.extensionId}`,
      `  crx         : ${result.crxPath} (${result.crxBytes} bytes)`,
      `  updates.xml : ${result.updatesXmlPath}`,
      `  windows.reg : ${result.windowsRegPath}`,
      `  macos.plist : ${result.macosPlistPath}`,
      `  id file     : ${result.extensionIdPath}`,
      "",
    ].join("\n"),
  );
}
