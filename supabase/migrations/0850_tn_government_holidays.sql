-- ============================================================================
-- Raagam ERP — 0850 Tamil Nadu government holidays, 2026 and 2027
--
-- The Calendar opens filled (user 2026-11-16: "we need to see all the govt
-- holidays like in default … they should either keep it as HL or they can
-- remove it … I want the whole calendar filled"). Every row is an ordinary
-- holiday (HL, paid), so HR removes one on Time Off ▸ Calendar by clicking it,
-- exactly as for a holiday they added themselves.
--
-- SOURCE: the Tamil Nadu public holiday lists as reported from the government
-- order — 2026: The News Minute (12 Nov 2025, all 24, matching DT Next on every
-- date it gives); 2027: GoodReturns (23 Oct 2026, reporting G.O. (Ms.) No. 613
-- of 6 Oct 2026). Left out: "Annual closing of accounts" on 1 April, which is
-- a BANK holiday only, not a day the factory closes.
--
-- 2027's moon-dated festivals (Ramzan, Muharram, Ayudha Poojai, Deepavali,
-- Mahavir Jayanti) differ by a day between sources; this uses the list
-- reported from the G.O. Correct one by clicking it on the Calendar.
--
-- Nothing is overwritten or deleted: a date already covered by a holiday
-- (e.g. one HR entered by hand) is skipped. Safe to run twice.
-- ============================================================================

with tn(d, name, category) as (
  values
    -- 2026
    ('2026-01-01'::date, 'NEW YEAR''S DAY',                         'Festival'),
    ('2026-01-15',       'PONGAL',                                  'Festival'),
    ('2026-01-16',       'THIRUVALLUVAR DAY',                       'Festival'),
    ('2026-01-17',       'UZHAVAR THIRUNAL',                        'Festival'),
    ('2026-01-26',       'REPUBLIC DAY',                            'National'),
    ('2026-02-01',       'THAI POOSAM',                             'Festival'),
    ('2026-03-19',       'TELUGU NEW YEAR''S DAY',                  'Festival'),
    ('2026-03-21',       'RAMZAN',                                  'Festival'),
    ('2026-03-31',       'MAHAVEER JAYANTHI',                       'Festival'),
    ('2026-04-03',       'GOOD FRIDAY',                             'Festival'),
    ('2026-04-14',       'TAMIL NEW YEAR''S DAY / DR. AMBEDKAR''S BIRTHDAY', 'Festival'),
    ('2026-05-01',       'MAY DAY',                                 'National'),
    ('2026-05-28',       'BAKRID',                                  'Festival'),
    ('2026-06-26',       'MUHARRAM',                                'Festival'),
    ('2026-08-15',       'INDEPENDENCE DAY',                        'National'),
    ('2026-08-26',       'MILAD-UN-NABI',                           'Festival'),
    ('2026-09-04',       'KRISHNA JAYANTHI',                        'Festival'),
    ('2026-09-14',       'VINAYAGAR CHATHURTHI',                    'Festival'),
    ('2026-10-02',       'GANDHI JAYANTHI',                         'National'),
    ('2026-10-19',       'AYUDHA POOJAI',                           'Festival'),
    ('2026-10-20',       'VIJAYADASAMI',                            'Festival'),
    ('2026-11-08',       'DEEPAVALI',                               'Festival'),
    ('2026-12-25',       'CHRISTMAS',                               'Festival'),
    -- 2027
    ('2027-01-01',       'NEW YEAR''S DAY',                         'Festival'),
    ('2027-01-15',       'PONGAL',                                  'Festival'),
    ('2027-01-16',       'THIRUVALLUVAR DAY',                       'Festival'),
    ('2027-01-17',       'UZHAVAR THIRUNAL',                        'Festival'),
    ('2027-01-22',       'THAI POOSAM',                             'Festival'),
    ('2027-01-26',       'REPUBLIC DAY',                            'National'),
    ('2027-03-10',       'RAMZAN',                                  'Festival'),
    ('2027-03-26',       'GOOD FRIDAY',                             'Festival'),
    ('2027-04-07',       'TELUGU NEW YEAR''S DAY',                  'Festival'),
    ('2027-04-14',       'TAMIL NEW YEAR''S DAY / DR. AMBEDKAR''S BIRTHDAY', 'Festival'),
    ('2027-04-19',       'MAHAVEER JAYANTHI',                       'Festival'),
    ('2027-05-01',       'MAY DAY',                                 'National'),
    ('2027-05-17',       'BAKRID',                                  'Festival'),
    ('2027-06-15',       'MUHARRAM',                                'Festival'),
    ('2027-08-15',       'INDEPENDENCE DAY / MILAD-UN-NABI',        'National'),
    ('2027-08-25',       'KRISHNA JAYANTHI',                        'Festival'),
    ('2027-09-04',       'VINAYAGAR CHATHURTHI',                    'Festival'),
    ('2027-10-02',       'GANDHI JAYANTHI',                         'National'),
    ('2027-10-08',       'AYUDHA POOJAI',                           'Festival'),
    ('2027-10-09',       'VIJAYADASAMI',                            'Festival'),
    ('2027-10-28',       'DEEPAVALI',                               'Festival'),
    ('2027-12-25',       'CHRISTMAS',                               'Festival')
)
insert into public.holidays (entry_date, category, name, pay_type, is_date_range, holiday_date, end_date)
select tn.d, tn.category, tn.name, 'Paid Holiday', false, tn.d, null
from tn
where not exists (
  select 1 from public.holidays h
  where tn.d between h.holiday_date and coalesce(h.end_date, h.holiday_date)
);
