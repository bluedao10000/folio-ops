import type { Episode, VisualReference, Layout } from "../../contracts/ops-types";
import { pool } from "../db/postgres";
import { OpsError } from "./config";

type Subject = Pick<Episode, "workSlug" | "characterSlug" | "chapterSlug">;
export async function library(subject: Subject, ids: string[] = []) {
  const result = await pool.query<VisualReference>(`
    SELECT id,label,kind,chapter_slug AS "chapterSlug" FROM growth.visual_references
    WHERE (
      (work_slug=$1 AND character_slug=$2 AND (chapter_slug=$3 OR kind IN ('standard','costume')))
      OR (cardinality($4::uuid[])>0 AND work_slug='uploaded')
    )
      AND (cardinality($4::uuid[])=0 OR id=ANY($4::uuid[]))
    ORDER BY (chapter_slug=$3) DESC, CASE kind WHEN 'frame' THEN 1 WHEN 'costume' THEN 2 ELSE 3 END,
      created_at DESC LIMIT 48`, [subject.workSlug, subject.characterSlug, subject.chapterSlug, ids]);
  return result.rows;
}

export function selectReferences(choices: VisualReference[], ids: string[], required: boolean) {
  if (ids.some(id => !choices.some(item => item.id === id))) throw new OpsError("参考图不属于当前作品、角色或剧集，请重新选择");
  if (ids.length) return ids;
  if (!required) return [];
  if (!choices.length) throw new OpsError("没有可用的角色参考图。请先选集并上传截图，或切换到自由创作。");
  return [choices[0].id];
}

export async function baseFor(id: string) {
  const { rows } = await pool.query<{base_id:string; reference_ids:string[]; layout:Layout}>(
    "SELECT base_id,reference_ids,layout FROM growth.poster_bases WHERE cover_id=$1", [id]);
  return rows[0];
}

export async function rememberBase(cover: string, base: string, references: string[], layout: Layout) {
  await pool.query("INSERT INTO growth.poster_bases(cover_id,base_id,reference_ids,layout) VALUES ($1,$2,$3,$4)",
    [cover, base, references, layout]);
}
