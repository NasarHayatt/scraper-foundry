import pymupdf, os
here = os.path.dirname(os.path.abspath(__file__))
doc = pymupdf.open(os.path.join(here, "..", "scraper-foundry-slides.pdf"))
os.makedirs(os.path.join(here, "png"), exist_ok=True)
for i, page in enumerate(doc):
    page.get_pixmap(dpi=96).save(os.path.join(here, "png", f"slide-{i+1:02d}.png"))
print(doc.page_count, "pages", doc[0].rect)
