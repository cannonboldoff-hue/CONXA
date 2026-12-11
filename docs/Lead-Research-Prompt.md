# Conxa Lead Research: Prompt, Connectors, Notes

## Limits

- Real company contacts cannot come from model memory. Emails and phones would be invented. The list must come from live sources; the prompt below makes Claude gather it and export a CSV.
- Do not ask for 1,000 in one run. Run 20 batches of 50, split by city and segment, then dedupe by website domain.
- A PDF can be built from the final CSV.

## Prompt (paste into Claude with Chrome and web search on)

```
You are a B2B research assistant for Conxa. Conxa learns a browser task by
watching a person do it once, then runs it on their own computer, the same way
every time. No data leaves the company. Best fit: regulated small and mid-size
offices doing repetitive browser work on government or broker portals.

TASK: Build a verified lead list of {50} companies in {CITY} in {SEGMENT}.

SEGMENTS (one per batch):
1. CA / accounting / tax firms (GST, Income Tax, MCA, TRACES filing)
2. Stockbrokers, sub-brokers, wealth and mutual fund distributors (NSE, BSE, KYC portals)
3. NBFCs, small finance banks, co-op banks, insurance brokers
4. Healthcare billing / TPA / hospital admin
5. Logistics, freight forwarders, customs brokers (ICEGATE, e-way bill)
6. Manufacturing SMEs with a finance / compliance / procurement team
7. HR and payroll service providers (EPFO, ESIC portals)
8. IT / BPO / back-office service providers that run portal or data work for
   banking, insurance and government clients (Centelon-type firms)

REFERENCE PROFILE: Centelon (Pune, IT services for banking and insurance).
Find similar firms.

FILTERS: India only. 10-500 employees. Handles client or financial data.
Skip: listed large caps, government bodies, companies with no website.

FOR EACH COMPANY collect, from public pages only:
- company_name, city, state, website
- segment, employee_range
- decision_maker_name + title (partner, director, COO, head of finance/ops)
- business_email (published on company site or official directory only)
- business_phone, linkedin_company_url, linkedin_person_url
- description (max 25 words: what they do)
- suggested_conxa_workflows (2-3, concrete, e.g. "Bulk GSTR-2B download for
  all client GSTINs", "Daily NSE contract note download + rename",
  "Form 26AS fetch per PAN")
- fit_score 1-5 and one-line reason
- source_urls (every field must trace to a URL)

RULES:
- Never guess an email, phone or name. Unknown = "NOT FOUND".
- No personal emails, no scraped personal mobile numbers. Business contacts only.
- Visit the real page; do not rely on memory.
- Dedupe by website domain.
- Work in chunks of 10, save progress to CSV after each chunk.

OUTPUT: CSV with the columns above, then a ranked top-10 with a
2-line outreach angle each.
```

Fill in `{CITY}` and `{SEGMENT}` per batch.

Suggested cities: Mumbai, Delhi NCR, Bengaluru, Chennai, Hyderabad, Pune, Ahmedabad, Kolkata, Surat, Jaipur.

## Connectors and plugins

| Need | Use |
|---|---|
| Live browsing of directories and company sites | Claude in Chrome |
| Web search | WebSearch / Fetch |
| Contact enrichment (verified business email and phone) | Apollo.io, Lusha or Hunter.io (APIs, some with MCP servers). Better than scraping. |
| Company lists with size and industry | Google Maps / Places API, LinkedIn Sales Navigator (manual export), Zaubacorp, Tofler, IndiaMART |
| Regulated-firm lists | ICAI member directory, NSE/BSE broker lists, SEBI registered intermediaries, IRDAI broker list, RBI NBFC list (official, free) |
| Storing results | Google Sheets |

Start with the official lists (ICAI, SEBI, IRDAI, RBI): free and accurate, they give the company names. Then use Apollo or Hunter for contacts.
