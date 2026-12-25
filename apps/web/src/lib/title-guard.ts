const SCRIPT = /<\s*script\b/i;
const MARKUP = /[<>]/;

export function titleIssue(value: string, max = 200, noun = "标题") {
  const trimmed = value.trim();
  if (!trimmed) return `请输入${noun}。`;
  if (trimmed.length > max) return `${noun}不能超过 ${max} 个字符。`;
  if (SCRIPT.test(trimmed) || MARKUP.test(trimmed)) return `${noun}不能包含脚本标签或尖括号。`;
  return "";
}
