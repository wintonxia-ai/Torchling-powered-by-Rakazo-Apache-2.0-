# 历史用量回执的原始字节与查阅副本

本目录的 [usage-current.json](usage-current.json) 是中途批次的查阅副本。本轮对该文件执行一次项目 Biome 格式化，未修改历史验证结论或其中记录的任何摘要。上一级 [usage-current.json](../usage-current.json) 属于最终批次，未参与格式化。

| 文件                                                     | 字节数 | SHA-256                                                            |
| -------------------------------------------------------- | -----: | ------------------------------------------------------------------ |
| [usage-current.original.zip](usage-current.original.zip) |   4811 | `01d285d409434eb01a20019a9274ae866659b10bfe21dc84d5476e23a8ba3c10` |
| ZIP 内的 usage-current.json                              |  19691 | `4b86a5ebf1641f1b38d2f2827e36db29b832dada9cd18871720c82517aa5de84` |
| [格式化副本](usage-current.json)                         |  19523 | `ef367dfab1e35cca1d2a5f98fecd3e98817f77a22410f97bb95d63725b084425` |

原摘要取自归档前的 C 清单与总清单，归档前总清单自身的 SHA-256 为 `49f075a8fe216d79b4081454307a01cd5adec906470e09757cab1a93fdc1db92`。ZIP 仅含原始回执和其对应的 `SHA256SUMS`。本目录原先留存的 [更早批次清单](SHA256SUMS.txt) 按原字节保留，未向其中追加新结果。

先以独占创建方式生成 ZIP，通过 CRC 并核对两个条目。格式化前分别用 Python zipfile 与 .NET ZipFile 从已落盘归档还原，在内存中与当时的原件逐字节比较，相同且摘要一致。随后在 dev 执行 `pnpm exec biome format --write yansheng/governance/wave1/rehearsal/previous-06/usage-current.json`。两份 JSON 解析后深度相等，排除字符串外的 JSON 空白字符后文本也完全相同。当前清单分别记录 ZIP 及查阅副本的文件摘要。

## 恢复与校验

在独立 PowerShell 进程进入指定项目的 dev 目录，执行下列命令。复原结果只放入内存变量 `$bytes`，不覆盖任何文件，不输出回执内容。

```powershell
$ErrorActionPreference = 'Stop'
$base = 'yansheng/governance/wave1/rehearsal/previous-06'
$archive = "$base/usage-current.original.zip"
$original = '4b86a5ebf1641f1b38d2f2827e36db29b832dada9cd18871720c82517aa5de84'
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne '01d285d409434eb01a20019a9274ae866659b10bfe21dc84d5476e23a8ba3c10') { throw 'zip digest' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $archive).Path)
try {
  if ($zip.Entries.Count -ne 2) { throw 'entries' }
  $reader = [IO.StreamReader]::new($zip.GetEntry('SHA256SUMS').Open())
  try {
    if ($reader.ReadToEnd().TrimEnd() -cne "$original  usage-current.json") { throw 'original checksum' }
  } finally { $reader.Dispose() }
  $stream = $zip.GetEntry('usage-current.json').Open()
  $buffer = [IO.MemoryStream]::new()
  try {
    $stream.CopyTo($buffer)
    $bytes = $buffer.ToArray()
    $buffer.Position = 0
    $digest = (Get-FileHash -InputStream $buffer -Algorithm SHA256).Hash
    if ($digest -ne $original -or $bytes.Length -ne 19691) { throw 'restored bytes' }
  } finally {
    $stream.Dispose()
    $buffer.Dispose()
  }
} finally { $zip.Dispose() }
$digest
$view = "$base/usage-current.json"
if ((Get-FileHash -LiteralPath $view -Algorithm SHA256).Hash -ne 'ef367dfab1e35cca1d2a5f98fecd3e98817f77a22410f97bb95d63725b084425') { throw 'view digest' }
$strict = [Text.UTF8Encoding]::new($false,$true)
$rawText = $strict.GetString($bytes)
$viewText = $strict.GetString([IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $view).Path))
$rawText | ConvertFrom-Json -ErrorAction Stop | Out-Null
$viewText | ConvertFrom-Json -ErrorAction Stop | Out-Null
$pattern = '"(?:[^"\\]|\\.)*"|[^" \r\n\t]+'
if (([regex]::Matches($rawText,$pattern).Value -join '') -cne ([regex]::Matches($viewText,$pattern).Value -join '')) { throw 'JSON changed' }
'Verified'
```

如需落盘，在本机另选独立的空恢复目录，使用系统解压工具仅解出 `usage-current.json` 和 `SHA256SUMS`。对解出的 JSON 运行 `Get-FileHash -Algorithm SHA256 -LiteralPath .\usage-current.json`，应与上表原始回执及 ZIP 内清单一致。请勿覆盖上级最终记录或本目录查阅副本。
