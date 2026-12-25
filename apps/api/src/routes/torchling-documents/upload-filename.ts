const blocked = /\.(html?|xhtml|exe|js)$/i;

export function blockedUploadFileName(name: string) {
  return blocked.test(name.trim());
}

export const blockedUploadError = "不支持上传网页或可执行脚本文件。请选择其他文件后重试。";
