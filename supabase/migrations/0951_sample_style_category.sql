-- 0951 — Sample Entry style lines carry a Style Category (client 2026-12-01).
--
-- "Add a Style Category field inside Sample Entry so that selecting an
-- Approved Sample in Order Entry automatically populates the Style Category."
--
-- Until now a sample style (`public.styles`) had no category of its own, so the
-- order-side seed (`loadSampleOrderSeed`, lib/orders/sample-link/service.ts)
-- could only reach one by matching the style NAME against `garment_styles` —
-- and abstained whenever the name matched none or two. This gives the sample
-- its own answer; the seed reads it first and keeps the name match as the
-- fallback for samples entered before the field existed.
--
-- Same target as the order's own `style_category_id`: `public.categories`
-- (the Garment item class's categories). Optional — existing samples have
-- none, and Sample Entry does not block on it.
--
-- !! A SECOND FK FROM `styles` TO `categories` (AGENTS.md "A SECOND FK BREAKS
-- EVERY EXISTING EMBED"). `styles.fabric_structure_id` (0683) already points
-- there, so after this a bare `categories(...)` embed on `styles` is
-- PGRST201-ambiguous. The pair is declared in scripts/check-embeds.mjs in the
-- same change; every embed must name its column (`categories!style_category_id`
-- / `categories!fabric_structure_id`).
--
-- No policy change: the column rides the existing row policies on `styles`,
-- including 0851/0853's orders:view read of approved samples.

alter table public.styles
  add column if not exists style_category_id uuid
    references public.categories(id) on delete set null;

create index if not exists styles_style_category_id_idx
  on public.styles (style_category_id);

comment on column public.styles.style_category_id is
  'Garment style category of the sample style (0951). Seeds Order Entry''s Style Category when this sample is picked.';
