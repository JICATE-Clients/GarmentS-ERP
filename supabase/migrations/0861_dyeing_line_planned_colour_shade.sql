-- 0861 · DYEING LINE — THE PLANNED COLOUR AND ITS SHADE GROUP, ON THE LINE (user 2026-11-17).
--
-- 0860 gave each colour a shade group on a new Process ▸ Colour Shade Groups screen and gave the
-- dyeing line a colour id from the colour master. The user, the same day: "Colour Shade Groups …
-- why here extra one, remove it, use planned colour, fetch from there" — and, asked where a shade
-- group should then come from, chose "pick it on the dyeing line".
--
-- So:
--   * the colour is the RE's PLANNED colour — a `color_name` off its current Fabric BOM
--     (`order_fabric_bom_lines.color_name`, what Planning ▸ Fabric BOM holds), stored as the
--     name the plan uses, not a master id;
--   * the SHADE GROUP is picked on the line beside it — and the dyer's Colour-wise rate for that
--     group (0860 `dyeing_confirmed_rates`, unchanged) fills the line's rate;
--   * `colour_shade_groups` goes. It was created by 0860 and holds 0 rows; `process_order_lines.
--     color_id` likewise holds no value (checked 2026-11-17 before this ran).

drop table if exists public.colour_shade_groups;

alter table public.process_order_lines drop column if exists color_id;
alter table public.process_order_lines
  add column if not exists color_name text,
  add column if not exists shade_group text
    check (shade_group is null or shade_group in ('white_bleach', 'light_pastels', 'medium_brights', 'dark_extra_dark', 'special_melange'));
comment on column public.process_order_lines.color_name is
  'Dyeing: the colour this line is dyed to — a planned colour of the RE''s Fabric BOM (0861).';
comment on column public.process_order_lines.shade_group is
  'Dyeing: the shade group picked for this line (0861) — finds the dyer''s Colour-wise confirmed rate.';
