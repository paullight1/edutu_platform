import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { findSeoCategory } from "../seo/seo-data";
import { shareableOpportunitySql } from "./opportunity-visibility";
import { stripInternalOpportunityFields } from "./public-opportunity-projection";

export const ARCHIVE_SIZE = 12;

export async function publicArchivePage(
  page: number,
  categorySlug?: string,
  search = "",
) {
  const category = findSeoCategory(categorySlug);
  if (categorySlug && !category)
    throw new BadRequestException("Unknown opportunity category");
  const term = search.trim();
  const searchFilters = term
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const pattern = "%" + word.replace(/[\\%_]/g, "\\$&") + "%";
      return sql`and concat_ws(' ', o.title, o.organization, o.location, o.category,
      o.summary, o.description, o.tags::text, o.metadata->>'benefits') ilike ${pattern}`;
    });
  const effectiveCategory = sql`coalesce(nullif(nullif(lower(trim(o.canonical_category)), 'other'), ''), lower(trim(o.category)))`;
  let categoryFilter = sql``;
  if (category?.keywords) {
    categoryFilter = sql`and concat_ws(' ', o.title, o.summary, o.tags::text)
      ~* '\\m(competition|contest|challenge|hackathon|prize|award)\\M'`;
  } else if (category) {
    const aliases = [category.canonicalCategory, ...category.aliases].map(
      (name) => sql`${name.toLowerCase().replace(/[- ]/g, "_")}`,
    );
    categoryFilter = sql`and replace(replace(${effectiveCategory}, ' ', '_'), '-', '_')
      in (${sql.join(aliases, sql`, `)})`;
  }
  // Keep only IDs in the count, and project card fields only for the visible page.
  const result = await db
    .execute(
      sql`
    with matches as materialized (
      select o.id, o.updated_at from opportunities o
      where ${shareableOpportunitySql("o")} ${categoryFilter} ${sql.join(searchFilters, sql` `)}
    ), visible as (
      select id from matches order by updated_at desc nulls last, id desc
      limit ${ARCHIVE_SIZE} offset ${(page - 1) * ARCHIVE_SIZE}
    )
    select (select count(*)::integer from matches) as total,
      coalesce(jsonb_agg(to_jsonb(card) order by card.updated_at desc nulls last, card.id desc)
        filter (where card.id is not null), '[]'::jsonb) as items
    from (select o.id, o.title, o.organization, o.category, o.canonical_category, o.location, o.is_remote, o.tags,
      left(o.summary, 600) as summary, o.image_url, o.close_date, o.updated_at,
      o.source_url, o.verification_status, o.last_verified_at,
      jsonb_build_object('source_image_url',o.metadata->'source_image_url',
        'share_card',jsonb_build_object('url',o.metadata->'share_card'->'url'),
        'deadline_confidence',o.metadata->'deadline_confidence',
        'deadline_needs_review',o.metadata->'deadline_needs_review',
        'deadline_reverified_at',o.metadata->'deadline_reverified_at',
        'verification_method',o.metadata->'verification_method') as metadata,
      o.description
      from visible join opportunities o using (id)) card
  `,
    )
    .catch(() => {
      throw new ServiceUnavailableException(
        "Opportunity catalogue unavailable",
      );
    });
  const [row] = Array.isArray(result) ? result : result.rows;
  const items = (row.items as Record<string, unknown>[]).map((record) => {
    const card = stripInternalOpportunityFields(record);
    delete card.description;
    return card;
  });
  const total = Number(row.total);
  return { items, total, hasNext: page * ARCHIVE_SIZE < total };
}
