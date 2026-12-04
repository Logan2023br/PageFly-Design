---
name: "review-collection-pages"
description: "Review Collection Pages - use this skill WHENEVER Tu sends HTML mockup(s) together with .pagefly file(s) and asks to check and/or fix the .pagefly against the HTML ('check va fix giua ban html va .pagefly', 'doi chieu .pagefly voi html', 'check bo page', 'review bo template', 'build lai .pagefly giong html', 'import xong roi check di'), or sends PageFly editor screenshots / page IDs of an imported set. Makes every .pagefly render IDENTICAL to its HTML in both the PageFly editor and live (layout, animation, fonts, padding, widths, image frames, icons, countdowns), applies the class + countdown + font rules, and runs the post-import real-render check through PageFly MCP. Usually a 7-page set (Home, Product, Collection, About, Contact, Blog Article, Sale). Use together with pagefly-builder when a page has no .pagefly yet."
---

# Review Collection Pages

Goal: every `.pagefly` in the set looks exactly like its HTML mockup, in the editor and on live.
The HTML is the source of truth. Do not "improve" the design; reproduce it (mention design
flaws you notice, but keep them unless Tu says otherwise).

## Standing rules (apply to every page, every time)

1. Build with the `pagefly-builder` skill plus every rule here.
2. **Class rule** - every class used by customCSS/customJS lives in the element's
   editor *Attributes -> HTML class* field = `data.className`. Names are semantic
   (`pu-hero-img-inset`, `pu-btn-icon`), never `pf-<n>` or auto names ending in a counter.
   `data.classGlobalStyling` keeps only `pf-*` theme presets. Linked sections get a real
   HTML ID = `data.id` (no JS that assigns ids).
3. **100% match** with the HTML: layout, animation, fonts, padding, width, image frames, icons.
4. **Product media** (ProductMedia3 on the product detail page: main photo + thumbnail strip)
   must look exactly like the mockup's gallery. Never leave MediaList2/MediaItem2 unstyled: on
   real PageFly the thumbnails then render at each photo's natural size (ragged row, no grid,
   no active state). Product-card media inside ProductList2 keep their own card frame.
5. **Countdown** in the mockup -> PageFly's native `CountDown` element (never Paragraph blocks
   + JS), styled exactly like the HTML.
6. **Fonts** free for commercial use only (Google Fonts OFL). Embed `@font-face` in customCSS
   so the editor (which does not run customJS) shows them too.
7. No own header/footer (theme provides them). No empty FlexBlock. No blank gap under the
   content in the editor. Collection pages: no sort/filter; buttons to other collections instead.
   Scroll effects must render as clean static layouts in the editor.
8. Deliver one `.pagefly` per page, not zipped, AND one set file `<Set> - All Pages.pagefly` that
   holds every page so Tu can import the whole set at once. The set file mirrors the source set
   file exactly (same entry names, order, zip-root entries). Validate every file so it imports
   without errors.

## Pipeline

```bash
S=/mnt/skills/user/review-collection-pages/scripts   # or wherever this skill is mounted
python $S/run_pipeline.py --pagefly <set.pagefly | dir of .pagefly> --html <mockups dir | zip> --out <out>
python $S/verify_offline.py <out>/work            # section-by-section diff vs HTML, 1440 + 390
python $S/build_set_file.py <out>/work <out> <set.pagefly>   # rebuild the set file after manual fixes
```

`run_pipeline.py` already writes the per-page files and the set file; after ANY manual JSON fix,
re-zip the changed page AND re-run `build_set_file.py` so both deliverables stay identical.

`run_pipeline.py` pairs each page JSON with its HTML by name, then runs four steps:

| Step | Script | What it fixes |
| --- | --- | --- |
| 1 | `image_and_class.py` | Image5 wrapper (see facts), class rule, renamed numbered classes in CSS/JS, `@font-face` |
| 2 | `editor_parity.py` | fill->hug in rows, data-URI icons -> Custom.HTML SVG, accordion right padding, bg layers, font inheritance, quantity input `margin:0`, ProductBadge text (`--badge`), ATC icon |
| 3 | `countdown.py` | paragraph countdowns -> native CountDown, geometry + fonts measured from the HTML at 1440 and 390 |
| 4 | `product_gallery.py` | product detail media = the mockup's: main photo ratio + frame (radius/bg/border/shadow), thumbnail strip columns/gap/margin, thumb ratio/radius/opacity, active-thumb outline - measured at 1440 and 390 |

Then read `verify_offline.py` output. `<<` on ProductList2 / product main / forms is expected
(emulator placeholders - check those on the real render). Any other `<<`: open it with
`compare_section.py <tag> <section-class> <width> <html> <emu.html>` (writes a side-by-side PNG),
find the cause, fix the JSON (surgical: the element's `styles[]` or customCSS), re-run verify.
Lazy-loaded images can cause a false `<<`; the side-by-side shows it.

If the source has no `.pagefly` yet, build it with `pagefly-builder` first, then run this pipeline.
After the pipeline, also run the pagefly-builder validator on each page JSON and check that every
`children` id exists, every `styles[]` id exists, no custom class is left in `classGlobalStyling`,
and no element (except Body/Layout) lacks `className`.

## Real-render check (after Tu imports)

The emulator is not PageFly. The final word is the real render:

1. Tu imports the files into store **loganpagefly** and says so (page IDs optional).
2. `PageFly:list_pages` with the set name -> pick the NEWEST import of each page (old imports
   of the same set keep their own timestamped titles).
3. `PageFly:screenshot_page` per page (Tu must approve the tool; each call counts toward the
   store's hourly preview limit - if hit, wait and continue).
4. Compare against the HTML screenshot at the same widths (desktop 1440, mobile 375/390),
   section by section: frames/aspect ratios, fonts, spacing, alignment, icons, FAQ, countdown, product media (main photo + thumbnails),
   product cards (style only - real store products replace the mockup's demo products).
5. Fix, re-deliver, ask Tu to re-import, repeat until identical. Tu does not need to send error
   screenshots; only editor-only problems (screenshot_page shows live, not the editor) need his
   screenshots.

## Reporting

Short, in Vietnamese: what was fixed (grouped by cause), what is verified and how (offline vs real
render), what is not verified yet, and the one thing needed from Tu next (import / approve tool).
Never claim "identical" for anything only checked offline.

Read `references/pagefly-runtime-facts.md` before fixing anything by hand.
