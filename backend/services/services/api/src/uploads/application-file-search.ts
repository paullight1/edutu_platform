import { pool } from "../db";

const documentTerms = {
  cv: "cv|resume|résumé|curriculum vitae",
  transcript: "transcripts?|academic record|statement of results",
  statement: "statement of purpose|personal statement|motivation letter|sop",
  reference: "reference|recommendation|referee",
  letter: "letter",
  photo: "photo(graph)?|headshot|portrait",
  certificate: "certificat(e|ion)|diploma",
} as const;

export async function applicationFileSearch(owner: string, purpose: string, mimeTypes: string[] | null) {
  const pattern = Object.hasOwn(documentTerms, purpose)
    ? "\\m(" + documentTerms[purpose as keyof typeof documentTerms] + ")\\M" : null;
  const kind = purpose === "statement" ? "essay" : purpose === "cv" || purpose === "transcript" ? purpose : null;
  const { rows } = await pool.query(
    `select id, kind, file_name as "fileName", mime_type as "mimeType", parse_status as "parseStatus",
       created_at as "createdAt", (array['filename', 'category', 'document text'])[rank] as "matchReason"
     from (
       select id, kind, file_name, mime_type, parse_status, created_at,
         case when translate(file_name, '_-', '  ') ~* $2 then 1 when kind = $3 then 2
           when parse_status = 'done' and left(extracted_text, 40000) ~* $2 then 3 else 4 end as rank
       from public.user_uploads
       where user_id = $1 and ($4::text[] is null or mime_type = any($4::text[]))
     ) files order by rank, created_at desc, id limit 50`,
    [owner, pattern, kind, mimeTypes],
  );
  return rows;
}
