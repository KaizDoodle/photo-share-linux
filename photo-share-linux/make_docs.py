# Generates media-dump-technical-docs.pdf — architecture flowcharts + code documentation.
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, PageBreak, Table, TableStyle, Flowable
)
from reportlab.graphics.shapes import Drawing, Rect, String, Line, Polygon

# ---- palette ----
ACCENT = colors.HexColor("#3b5bdb")
ACCENT_LIGHT = colors.HexColor("#dbe4ff")
INK = colors.HexColor("#1a1a26")
DIM = colors.HexColor("#5a5a6e")
LINE = colors.HexColor("#c4c4d0")
BOX_BG = colors.HexColor("#eef1fb")
STORE_BG = colors.HexColor("#e6f7ed")
STORE_BORDER = colors.HexColor("#37b24d")
DECISION_BG = colors.HexColor("#fff3bf")
DECISION_BORDER = colors.HexColor("#f0a000")

styles = getSampleStyleSheet()
styles.add(ParagraphStyle("H1b", parent=styles["Heading1"], textColor=ACCENT, fontSize=20, spaceAfter=10))
styles.add(ParagraphStyle("H2b", parent=styles["Heading2"], textColor=INK, fontSize=14, spaceBefore=14, spaceAfter=6))
styles.add(ParagraphStyle("H3b", parent=styles["Heading3"], textColor=ACCENT, fontSize=11.5, spaceBefore=10, spaceAfter=3))
styles.add(ParagraphStyle("Body2", parent=styles["BodyText"], fontSize=10, leading=15, textColor=INK, spaceAfter=6))
styles.add(ParagraphStyle("Mono", parent=styles["Code"], fontSize=8.5, leading=12, textColor=INK))
styles.add(ParagraphStyle("Cap", parent=styles["BodyText"], fontSize=9, textColor=DIM, alignment=1, spaceBefore=4))
styles.add(ParagraphStyle("CoverTitle", parent=styles["Title"], fontSize=36, leading=44, textColor=ACCENT, spaceAfter=12))
styles.add(ParagraphStyle("CoverSub", parent=styles["Title"], fontSize=15, leading=20, textColor=DIM, fontName="Helvetica", spaceAfter=0))

def wrap_lines(text, maxlen):
    words, lines, cur = text.split(), [], ""
    for w in words:
        if len(cur) + len(w) + 1 <= maxlen:
            cur = (cur + " " + w).strip()
        else:
            lines.append(cur); cur = w
    if cur: lines.append(cur)
    return lines

def box(d, x, y, w, h, title, sub=None, kind="proc"):
    bg, border = BOX_BG, ACCENT
    if kind == "store": bg, border = STORE_BG, STORE_BORDER
    if kind == "decision": bg, border = DECISION_BG, DECISION_BORDER
    d.add(Rect(x, y, w, h, rx=7, ry=7, fillColor=bg, strokeColor=border, strokeWidth=1.3))
    cx = x + w / 2
    tlines = wrap_lines(title, int(w / 6.2))
    if sub:
        slines = wrap_lines(sub, int(w / 5.0))
        total = len(tlines) * 13 + len(slines) * 10
        ty = y + h / 2 + total / 2 - 11
        for ln in tlines:
            d.add(String(cx, ty, ln, textAnchor="middle", fontName="Helvetica-Bold", fontSize=10, fillColor=INK)); ty -= 13
        for ln in slines:
            d.add(String(cx, ty, ln, textAnchor="middle", fontName="Helvetica", fontSize=8, fillColor=DIM)); ty -= 10
    else:
        ty = y + h / 2 + (len(tlines) * 13) / 2 - 11
        for ln in tlines:
            d.add(String(cx, ty, ln, textAnchor="middle", fontName="Helvetica-Bold", fontSize=10, fillColor=INK)); ty -= 13

def arrow(d, x1, y1, x2, y2, label=None):
    d.add(Line(x1, y1, x2, y2, strokeColor=DIM, strokeWidth=1.2))
    import math
    ang = math.atan2(y2 - y1, x2 - x1)
    sz = 6
    p = [x2, y2,
         x2 - sz * math.cos(ang - 0.5), y2 - sz * math.sin(ang - 0.5),
         x2 - sz * math.cos(ang + 0.5), y2 - sz * math.sin(ang + 0.5)]
    d.add(Polygon(p, fillColor=DIM, strokeColor=DIM))
    if label:
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2
        d.add(String(mx + 6, my, label, textAnchor="start", fontName="Helvetica-Oblique", fontSize=7.5, fillColor=DIM))

class Diagram(Flowable):
    def __init__(self, drawing):
        super().__init__(); self.drawing = drawing
        self.width = drawing.width; self.height = drawing.height
    def draw(self):
        self.drawing.drawOn(self.canv, 0, 0)

# ---------- Diagram 1: system architecture (vertical) ----------
def architecture_diagram():
    W, H = 460, 430
    d = Drawing(W, H)
    cx = W / 2; bw = 230; bh = 42; gap = 30
    ys = H - bh
    steps = [
        ("Friend's Browser / Phone", "uploads & downloads photos", "proc"),
        ("Cloudflare Global Network", "free HTTPS cert · custom domain · hides home IP", "proc"),
        ("cloudflared  (Tunnel client)", "secure outbound-only connection — no port forwarding", "proc"),
        ("Node.js + Express server", "localhost:3000 · REST API", "proc"),
    ]
    labels = ["HTTPS / port 443", "encrypted tunnel", "localhost:3000", None]
    prev_bottom = None
    for i, (t, s, k) in enumerate(steps):
        y = ys - i * (bh + gap)
        box(d, cx - bw / 2, y, bw, bh, t, s, k)
        if prev_bottom is not None:
            arrow(d, cx, prev_bottom, cx, y + bh, labels[i - 1])
        prev_bottom = y
    # bottom split to two stores
    y_store = prev_bottom - gap - bh
    box(d, cx - bw / 2 - 5, y_store, 115, bh, "SQLite database", "rooms, photos, users, sessions", "store")
    box(d, cx + 5, y_store, 115, bh, "Local disk", "uploads/  cache/", "store")
    arrow(d, cx - 40, prev_bottom, cx - 60, y_store + bh)
    arrow(d, cx + 40, prev_bottom, cx + 60, y_store + bh)
    return d

# ---------- Diagram 2: upload decision flow ----------
def upload_flow_diagram():
    W, H = 460, 470
    d = Drawing(W, H)
    cx = W / 2; bw = 220; bh = 38
    y = H - bh
    box(d, cx - bw/2, y, bw, bh, "User drops photos/videos", None, "proc"); top = y
    y -= 58; box(d, cx - 80, y, 160, 44, "Single file > 80 MB?", None, "decision")
    arrow(d, cx, top, cx, y + 44)
    dec_y = y
    # branch labels, placed clearly below the decision box (not overlapping it)
    d.add(String(cx - 58, dec_y - 16, "no", textAnchor="end", fontName="Helvetica-Oblique", fontSize=8, fillColor=DIM))
    d.add(String(cx + 58, dec_y - 16, "yes", textAnchor="start", fontName="Helvetica-Oblique", fontSize=8, fillColor=DIM))
    # left branch: small (multipart batch)
    lx = cx - 130
    y -= 60; box(d, lx - 70, y, 150, bh, "Batch into ≤80 MB", "multipart POST", "proc")
    arrow(d, cx - 40, dec_y, lx + 10, y + bh)
    y2 = y
    y -= 52; box(d, lx - 70, y, 150, bh, "multer saves to disk", None, "proc"); arrow(d, lx + 10, y2, lx + 10, y + bh)
    small_bottom = y
    # right branch: big (chunked)
    rx = cx + 130
    y = dec_y - 60; box(d, rx - 80, y, 160, bh, "Slice into 50 MB chunks", None, "proc")
    arrow(d, cx + 40, dec_y, rx - 10, y + bh)
    y3 = y
    y -= 52; box(d, rx - 80, y, 160, bh, "PUT each chunk", "resume on failure", "proc"); arrow(d, rx - 10, y3, rx - 10, y + bh)
    y4 = y
    y -= 52; box(d, rx - 80, y, 160, bh, "Server reassembles", None, "proc"); arrow(d, rx - 10, y4, rx - 10, y + bh)
    big_bottom = y
    # merge to record
    my = min(small_bottom, big_bottom) - 56
    box(d, cx - 95, my, 190, bh, "Record metadata in SQLite", "+ enforce tier quota", "store")
    arrow(d, lx + 10, small_bottom, cx - 40, my + bh)
    arrow(d, rx - 10, big_bottom, cx + 40, my + bh)
    y5 = my
    my -= 52; box(d, cx - 95, my, 190, bh, "Gallery refreshes", None, "proc"); arrow(d, cx, y5, cx, my + bh)
    return d

# ---------- Diagram 3: auth/session flow ----------
def auth_flow_diagram():
    W, H = 460, 180
    d = Drawing(W, H)
    bw, bh = 100, 50; y = H - bh - 10
    xs = [20, 140, 260, 360]
    box(d, xs[0], y, bw, bh, "Sign up", "email + password", "proc")
    box(d, xs[1], y, bw, bh, "bcrypt hash", "salted, one-way", "proc")
    box(d, xs[2], y, 90, bh, "Store user", "in SQLite", "store")
    box(d, xs[3], y, 90, bh, "Session cookie", "HttpOnly·Secure", "proc")
    arrow(d, xs[0]+bw, y+bh/2, xs[1], y+bh/2)
    arrow(d, xs[1]+bw, y+bh/2, xs[2], y+bh/2)
    arrow(d, xs[2]+90, y+bh/2, xs[3], y+bh/2)
    return d

def hr():
    t = Table([[""]], colWidths=[6.7*inch])
    t.setStyle(TableStyle([("LINEBELOW", (0,0), (-1,-1), 0.5, LINE)]))
    return t

def kv_table(rows, col0=1.5*inch, col1=5.0*inch, header=None):
    data = []
    if header: data.append([Paragraph(f"<b>{h}</b>", styles["Body2"]) for h in header])
    for r in rows:
        data.append([Paragraph(str(r[0]), styles["Body2"]), Paragraph(str(r[1]), styles["Body2"])])
    t = Table(data, colWidths=[col0, col1])
    ts = [("VALIGN",(0,0),(-1,-1),"TOP"),
          ("LINEBELOW",(0,0),(-1,-1),0.4,LINE),
          ("TOPPADDING",(0,0),(-1,-1),5),("BOTTOMPADDING",(0,0),(-1,-1),5),
          ("LEFTPADDING",(0,0),(-1,-1),4),("RIGHTPADDING",(0,0),(-1,-1),6)]
    if header:
        ts += [("BACKGROUND",(0,0),(-1,0),ACCENT_LIGHT),("LINEBELOW",(0,0),(-1,0),0.8,ACCENT)]
    t.setStyle(TableStyle(ts))
    return t

def three_col(rows, header, widths):
    data = [[Paragraph(f"<b>{h}</b>", styles["Body2"]) for h in header]]
    for r in rows:
        data.append([Paragraph(str(c), styles["Body2"]) for c in r])
    t = Table(data, colWidths=widths)
    t.setStyle(TableStyle([
        ("VALIGN",(0,0),(-1,-1),"TOP"),
        ("BACKGROUND",(0,0),(-1,0),ACCENT_LIGHT),
        ("LINEBELOW",(0,0),(-1,0),0.8,ACCENT),
        ("LINEBELOW",(0,1),(-1,-1),0.4,LINE),
        ("TOPPADDING",(0,0),(-1,-1),5),("BOTTOMPADDING",(0,0),(-1,-1),5),
        ("LEFTPADDING",(0,0),(-1,-1),4),("RIGHTPADDING",(0,0),(-1,-1),6),
    ]))
    return t

# ===================== build document =====================
story = []

# cover
story += [Spacer(1, 1.6*inch),
          Paragraph("media-dump", styles["CoverTitle"]),
          Paragraph("Technical Documentation", styles["CoverSub"]),
          Spacer(1, 0.3*inch),
          Paragraph("Architecture, data flow, and code reference", styles["Cap"]),
          Spacer(1, 1.4*inch),
          Paragraph("Original-quality photo &amp; video sharing — a Node.js + Express web app, "
                    "self-hosted and exposed to the internet through a Cloudflare Tunnel.", styles["Body2"]),
          PageBreak()]

# 1. architecture
story += [Paragraph("1. System Architecture", styles["H1b"]),
          Paragraph("How a request travels from a friend's phone to the files on your PC. The tunnel means "
                    "there is no port forwarding and the home IP address is never exposed.", styles["Body2"]),
          Spacer(1, 8), Diagram(architecture_diagram()),
          Paragraph("Figure 1 — Request path and storage layout.", styles["Cap"]),
          PageBreak()]

# 2. upload flow
story += [Paragraph("2. Upload Flow", styles["H1b"]),
          Paragraph("Files are routed down one of two paths depending on size, so uploads always stay under "
                    "Cloudflare's 100 MB per-request limit. Large videos are sliced and reassembled.", styles["Body2"]),
          Spacer(1, 8), Diagram(upload_flow_diagram()),
          Paragraph("Figure 2 — Multipart batch path (small files) vs. resumable chunked path (large files).", styles["Cap"]),
          PageBreak()]

# 3. auth flow + db schema
story += [Paragraph("3. Accounts &amp; Sessions", styles["H1b"]),
          Paragraph("Passwords are never stored in plaintext — they are salted and hashed with bcrypt. A signed, "
                    "HttpOnly cookie keeps the user logged in across requests.", styles["Body2"]),
          Spacer(1, 8), Diagram(auth_flow_diagram()),
          Paragraph("Figure 3 — Signup &amp; session creation.", styles["Cap"]),
          Spacer(1, 16),
          Paragraph("Database Schema", styles["H2b"]),
          Paragraph("SQLite, four main tables. Deleting a room cascade-deletes its photos via a foreign key.", styles["Body2"])]
schema = [
    ("rooms", "code (PK), label, created_at, expires_at, pinned, owner_id"),
    ("photos", "id (PK), room_code (FK→rooms, cascade), original_name, stored_path, size_bytes, mime_type, uploaded_at, uploader_id"),
    ("users", "id (PK), email (unique), password_hash, plan, stripe_customer_id, created_at"),
    ("pending_uploads", "id (PK), room_code (FK), original_name, size_bytes, chunk_size, total_chunks, uploader_id, created_at"),
]
story += [Spacer(1,4), kv_table(schema, col0=1.4*inch, col1=5.1*inch, header=["Table", "Columns"]), PageBreak()]

# 4. tech stack
story += [Paragraph("4. Technology Stack", styles["H1b"])]
stack = [
    ("Node.js", "JavaScript runtime", "One language across front &amp; back end"),
    ("Express", "Web framework / routing", "Minimal, keeps HTTP concepts visible"),
    ("better-sqlite3", "SQLite database driver", "Zero-setup DB; real SQL"),
    ("multer", "Parses file uploads", "Receiving multipart/form-data"),
    ("sharp", "Image processing", "Thumbnails &amp; HEIC→JPEG conversion"),
    ("archiver", "ZIP streaming", "Download-all-as-zip"),
    ("bcryptjs", "Password hashing", "Never store plaintext passwords"),
    ("express-session", "Session management", "Keeps users logged in"),
    ("better-sqlite3-session-store", "Session storage", "Sessions survive restarts"),
    ("stripe", "Payments", "$5/mo Pro subscription (test mode)"),
    ("dotenv", "Loads .env secrets", "Keep API keys out of code &amp; git"),
    ("cloudflared", "Cloudflare Tunnel client", "Public access, no port forwarding"),
]
story += [three_col(stack, ["Package", "What it does", "Why"], [1.7*inch, 1.9*inch, 3.1*inch]), PageBreak()]

# 5. module reference
story += [Paragraph("5. Code Modules", styles["H1b"]),
          Paragraph("Each file has one clear responsibility.", styles["Body2"]), Spacer(1,4)]
mods = [
    ("server.js", "The Express app. Wires every route together: rooms, photos, uploads, auth, billing, static files. "
                  "Holds the session, quota, and Stripe-webhook middleware, and serves the landing page on the root "
                  "domain vs. the app on the share subdomain."),
    ("db.js", "Opens the SQLite database, creates the tables, and runs lightweight migrations (adding new columns "
              "to existing tables without losing data)."),
    ("rooms.js", "Create / look up / update / delete rooms, and generate the short room codes (avoiding "
                 "look-alike characters like 0/O and 1/l)."),
    ("photos.js", "File storage on disk, MIME-type detection, lazy thumbnail generation, and HEIC→JPEG conversion. "
                  "Metadata goes in the database, bytes go on disk."),
    ("chunked-uploads.js", "The resumable large-file protocol: initialise an upload, write each chunk atomically, "
                           "then reassemble and verify the final file."),
    ("quota.js", "Resolves the right storage limit for a room: 1 GB per anonymous room, or an account-wide total "
                 "(5 GB free, 50 GB Pro)."),
    ("auth.js", "User signup &amp; login. bcrypt password hashing, email validation, and defences against user "
                "enumeration and timing attacks."),
    ("billing.js", "Stripe Checkout session creation and webhook handling — flips an account to Pro when a "
                   "subscription payment succeeds."),
    ("expirer.js", "Background job that deletes rooms past their 30-day expiry (unless pinned), cleaning up files, "
                   "thumbnails, and cache."),
    ("public/*", "The front end: plain HTML, CSS, and vanilla JavaScript — landing page, app home, room view, "
                 "auth pages, and the account dashboard."),
]
story += [kv_table(mods, col0=1.5*inch, col1=5.0*inch, header=["File", "Responsibility"]), PageBreak()]

# 6. API reference
story += [Paragraph("6. API Reference", styles["H1b"]),
          Paragraph("REST endpoints, grouped by purpose. Verbs and status codes follow standard conventions.", styles["Body2"]), Spacer(1,4)]
api = [
    ("POST", "/rooms", "Create a room (owned by you if logged in)"),
    ("GET", "/rooms/:code", "Room info + usage"),
    ("PATCH", "/rooms/:code", "Rename or pin/unpin"),
    ("DELETE", "/rooms/:code", "Delete a room (owner only)"),
    ("GET", "/rooms/:code/photos", "List photos"),
    ("POST", "/rooms/:code/photos", "Upload (multipart, small files)"),
    ("GET", "/rooms/:code/photos/:id", "Download original (or ?as=jpeg, ?download=1)"),
    ("GET", "/rooms/:code/photos/:id/thumb", "Thumbnail"),
    ("DELETE", "/rooms/:code/photos/:id", "Delete a photo (uploader only)"),
    ("GET", "/rooms/:code/zip", "Download all as a zip"),
    ("POST", "/rooms/:code/uploads", "Begin a chunked upload (large files)"),
    ("PUT", "/rooms/:code/uploads/:id/chunks/:n", "Upload one chunk"),
    ("POST", "/rooms/:code/uploads/:id/finish", "Reassemble &amp; record"),
    ("POST", "/auth/signup · /auth/login · /auth/logout", "Account auth"),
    ("GET", "/account/rooms", "Your rooms (cross-device)"),
    ("POST", "/billing/checkout", "Start Stripe checkout"),
    ("POST", "/billing/webhook", "Stripe payment events"),
]
data = [[Paragraph("<b>Method</b>", styles["Body2"]), Paragraph("<b>Endpoint</b>", styles["Body2"]), Paragraph("<b>Purpose</b>", styles["Body2"])]]
for m, e, p in api:
    data.append([Paragraph(f"<font face='Courier'><b>{m}</b></font>", styles["Body2"]),
                 Paragraph(f"<font face='Courier' size='8'>{e}</font>", styles["Body2"]),
                 Paragraph(p, styles["Body2"])])
t = Table(data, colWidths=[0.8*inch, 2.9*inch, 3.0*inch])
t.setStyle(TableStyle([
    ("VALIGN",(0,0),(-1,-1),"TOP"),
    ("BACKGROUND",(0,0),(-1,0),ACCENT_LIGHT),("LINEBELOW",(0,0),(-1,0),0.8,ACCENT),
    ("LINEBELOW",(0,1),(-1,-1),0.4,LINE),
    ("TOPPADDING",(0,0),(-1,-1),4),("BOTTOMPADDING",(0,0),(-1,-1),4),
    ("LEFTPADDING",(0,0),(-1,-1),4),("RIGHTPADDING",(0,0),(-1,-1),5),
]))
story += [t]

def footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 8); canvas.setFillColor(DIM)
    canvas.drawString(0.8*inch, 0.5*inch, "media-dump — Technical Documentation")
    canvas.drawRightString(7.7*inch, 0.5*inch, f"Page {doc.page}")
    canvas.restoreState()

doc = SimpleDocTemplate("media-dump-technical-docs.pdf", pagesize=letter,
                        leftMargin=0.8*inch, rightMargin=0.8*inch, topMargin=0.7*inch, bottomMargin=0.8*inch,
                        title="media-dump Technical Documentation", author="media-dump")
doc.build(story, onFirstPage=footer, onLaterPages=footer)
print("wrote media-dump-technical-docs.pdf")
