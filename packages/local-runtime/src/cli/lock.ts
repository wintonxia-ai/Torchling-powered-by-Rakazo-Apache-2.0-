import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
export class Busy extends Error {}
// OS-managed range locks avoid PID reuse and unlink races. Never unlink a live
// lock file. A crash releases the exclusive lock even if the empty file remains.
export function acquire(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error("unsafe lock");
  const lock = new DatabaseSync(path);
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    if ((error as { errcode?: number }).errcode === 5)
      throw new Busy("同一设备已有进程运行，请先停止后重试。");
    throw error;
  }
  return () => {
    if (lock.isOpen) lock.close();
  };
}
