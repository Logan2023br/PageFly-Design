# PageFly runtime facts (learned the hard way, Oct 2026)

These are the differences between "emulated HTML" and real PageFly that broke the Aurum set.

## Image5 root IS the <img>
- PageFly's own authoring guide: "the root element is the <img> itself - a `& img` rule there
  matches nothing". So `styles[]` `& img` selectors, CSS like `.frame img {...}` and pseudo
  elements on the image class (`::before` on an <img> never renders) are all lost.
- Symptoms: images at their natural aspect ratio, uneven card grids, arch/circle frames
  missing, inset images in the wrong place.
- Fix used: wrap the Image5 in a FlexBlock that carries the old wrapper styles + classes and
  put the `& img` rules on the Image5 `&`. The DOM then matches the HTML (div > img).
- MediaMain3 is different: the photo address is `& > div img` (keep it). A crop ratio there is
  THREE declarations: `--pf-aspect-ratio-type`, `--pf-aspect-ratio-value`, `aspect-ratio` (same
  value, spaced `4 / 5`), or the inspector's Ratio field reads `--` and the merchant cannot undo it.
  Never put aspect-ratio on the ProductMedia3 root (collapses the gallery, clips the strip).

## Product detail gallery (ProductMedia3 > MediaMain3 + MediaList2 > MediaItem2)
- Thumbnail strip on = `ProductMedia3.data.showList` per device; position = `listPosition`
  (0 above, 1 right, 2 below, 3 left). Columns = `MediaList2.data.slidesToShow` per device,
  arrows = `MediaList2.data.navStyle` ('none').
- MediaItem2 styleable: `&`, `&:hover`, `&[data-active="true"]` (selected thumb). With no style the
  thumbnails take each photo's natural size: ragged strip (seen on several sets). product_gallery.py
  writes ratio/fit/radius/opacity on `&` (+ `& img` in case the root is a wrapper) and the active
  outline on `&[data-active="true"]`.
- Strip spacing: `gap`/`margin-top` on MediaList2 `&`. Whether the slider honours `gap` is not
  documented - confirm on the real render; if not, fall back to MediaItem2 padding.

## Editor-only behaviour
- customJS does not run in the editor: fonts loaded by JS fall back to the editor/theme font
  (Poppins). Embed @font-face in customCSS. Paragraph4 inner text nodes may carry their own
  font: add `#__pf [data-pf-type="Paragraph4"] * {font-family:inherit !important}` (and Heading2,
  Button2, Accordion3.Header).
- data: URI images (SVG icons) show a "TRANSPARENT PNG ICON" placeholder in the editor.
  Use Custom.HTML with the inline SVG (exact shape and colour).
- `--pf-flex-layout-width: fill` on a child of a horizontal/wrap row is treated as flex-grow by
  the editor even when the CSS only says `align-self: stretch`. Declare `hug` + `width: fit-content`
  (keep align-self so the cross axis does not change). Symptom: countdown boxes stuck left.
- Absolutely positioned full-cover layers (`position:absolute; inset:0`) can be anchored to the
  section's inner `.pf-flex-section` in the editor: set it `position:static`.

## Elements
- Accordion3 header: keep `padding-right >= 32px` (40 used) or the toggle covers long labels.
  Icon selector: `& > details > summary > div > .pf-accordion-icon` (color + height).
- ProductBadge: `data.text` is a template (default shows "<Discount>%, only <Stock> left").
  Set it to the mockup's badge wording (keep `<div class="syntax-tag">` tokens if used).
- ProductQuantity's QuantityField renders a bare `<input type="number">` that picks up the
  theme's/browser's input margin: the field sits off-centre and the control's height breaks on
  every product page. Always `margin:0` on it (styles[] `&` + customCSS
  `#__pf [data-pf-type="QuantityField"]{margin:0 !important}`) - editor_parity.py does this.
- ProductATC2 icon shows only with `showIcon:true`, `buttonType:"iconWithText"`, `iconPos`.
- CountDown: data `countdownType/startTime/endType/endTime/repeat/showColon/label/timeData`,
  children = one CountdownNumber + one CountdownLabel template (rendered once per unit).
  Inner DOM is not documented: style number + label as the two halves of one box (number box
  = top border/padding + number + gap, label box = label + bottom padding/border, same width,
  `margin: 0 gap/2`, root `margin: 0 -gap/2`) so it looks right whatever the inner layout is.
- font-size in `styles[]`: px or em only (clamp() ships as its max). customCSS may use clamp().
- Icon2 is FontAwesome only (no custom SVG).

## Tools
- PageFly MCP `get_pagefly_guide(part="style", elementTypes=[...])` is the authoritative source for
  how an element renders; read it when a new element type is involved.
- `screenshot_page(pageId)` renders the saved page with the real runtime (live, not editor),
  desktop 1440 + mobile 375. The storefront preview link is password protected, so screenshots
  are the only way to see the real render.
