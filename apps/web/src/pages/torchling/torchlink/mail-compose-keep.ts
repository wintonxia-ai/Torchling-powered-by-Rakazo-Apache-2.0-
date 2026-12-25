export type ComposeSnap = {
  to: string;
  cc: string;
  subject: string;
  body: string;
};

const prefix = "torchling.mail.compose:";

export function composeStoreKey(identity: string) {
  return prefix + identity;
}

export function readComposeSnap(identity: string): ComposeSnap | undefined {
  if (!identity) return;
  try {
    const raw = sessionStorage.getItem(composeStoreKey(identity));
    if (!raw) return;
    const value = JSON.parse(raw) as ComposeSnap;
    if (
      typeof value?.subject !== "string" ||
      typeof value.body !== "string" ||
      typeof value.to !== "string" ||
      typeof value.cc !== "string"
    )
      return;
    if (!value.subject && !value.body && !value.to && !value.cc) return;
    return value;
  } catch {
    return;
  }
}

export function writeComposeSnap(identity: string, snap: ComposeSnap) {
  if (!identity) return;
  if (!snap.subject && !snap.body && !snap.to && !snap.cc) {
    sessionStorage.removeItem(composeStoreKey(identity));
    return;
  }
  sessionStorage.setItem(composeStoreKey(identity), JSON.stringify(snap));
}

export function clearComposeSnap(identity: string) {
  if (identity) sessionStorage.removeItem(composeStoreKey(identity));
}

export function clearAllComposeSnaps() {
  const keys: string[] = [];
  for (let i = 0; i < sessionStorage.length; i++) {
    const key = sessionStorage.key(i);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  for (const key of keys) sessionStorage.removeItem(key);
}

export function readComposeDom(root: ParentNode = document): ComposeSnap | undefined {
  const subject = root.querySelector<HTMLInputElement>("#compose-subject");
  const body = root.querySelector<HTMLTextAreaElement>("#compose-body");
  if (!subject || !body) return;
  return {
    to: root.querySelector<HTMLInputElement>("#compose-to")?.value ?? "",
    cc: root.querySelector<HTMLInputElement>("#compose-cc")?.value ?? "",
    subject: subject.value,
    body: body.value,
  };
}

export function splitAddr(value: string) {
  return value
    .split(/[,;]/)
    .map((item) => item.trim())
    .filter(Boolean);
}
