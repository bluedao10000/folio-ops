import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ObjectStore } from "../../contracts/ops-types";
import { OpsError, parseOps, uuid } from "./validation";

const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const maxBytes = 22 * 1024 * 1024;

function directory(): string {
  return path.resolve(process.env.OPS_DATA_DIR ?? ".ops-data", "objects");
}

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

export function mediaObjectId(mediaUrl: string | undefined): string {
  const match = /^\/api\/media\/([^/]+)$/.exec(mediaUrl ?? "");
  return parseOps(uuid, match?.[1]);
}

export const objects: ObjectStore = {
  async put(id, png) {
    const objectId = parseOps(uuid, id);
    const bytes = Buffer.from(png);
    if (bytes.length <= pngMagic.length || bytes.length > maxBytes
      || !bytes.subarray(0, pngMagic.length).equals(pngMagic)) {
      throw new OpsError(400, "图片必须是有效大小的 PNG");
    }
    const dir = directory();
    const destination = path.join(dir, `${objectId}.png`);
    const temporary = path.join(dir, `.${randomUUID()}.tmp`);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    try {
      await writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
      try {
        await link(temporary, destination);
      } catch (error) {
        if (!isErrno(error, "EEXIST")) throw error;
        if (!bytes.equals(await readFile(destination))) throw new OpsError(409, "图片标识已使用");
      }
    } finally {
      await rm(temporary, { force: true });
    }
    return `/api/media/${objectId}`;
  },

  async get(id) {
    const objectId = parseOps(uuid, id);
    try {
      return await readFile(path.join(directory(), `${objectId}.png`));
    } catch (error) {
      if (isErrno(error, "ENOENT")) throw new OpsError(404, "图片不存在");
      throw error;
    }
  },
};
