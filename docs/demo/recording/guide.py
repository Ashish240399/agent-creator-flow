"""Builds the Agent Creator usage guide (A4 PDF) from the screenshots the recording scripts saved."""
import json, os
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.colors import HexColor, white
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (BaseDocTemplate, Frame, Image as RLImage, KeepTogether, NextPageTemplate, PageBreak,
                                PageTemplate, Paragraph, Spacer, Table, TableStyle)

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
ANN = os.path.join(HERE, "annotated")
os.makedirs(OUT, exist_ok=True)
os.makedirs(ANN, exist_ok=True)

FONT_DIR = "/usr/share/fonts/truetype/crosextra"
pdfmetrics.registerFont(TTFont("Body", os.path.join(FONT_DIR, "Carlito-Regular.ttf")))
pdfmetrics.registerFont(TTFont("Body-Bold", os.path.join(FONT_DIR, "Carlito-Bold.ttf")))
pdfmetrics.registerFont(TTFont("Body-Italic", os.path.join(FONT_DIR, "Carlito-Italic.ttf")))
pdfmetrics.registerFont(TTFont("Sym", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"))
pdfmetrics.registerFontFamily("Body", normal="Body", bold="Body-Bold", italic="Body-Italic", boldItalic="Body-Bold")

INK = HexColor("#1b1838")
MUTED = HexColor("#5d5a72")
BRAND = HexColor("#4f3fd6")
BRAND_SOFT = HexColor("#eeebff")
LINE = HexColor("#dcd9ea")
APP_URL = "agent-creator-flow.vercel.app"

S = {
    "body": ParagraphStyle("body", fontName="Body", fontSize=10.5, leading=15, textColor=INK),
    "muted": ParagraphStyle("muted", fontName="Body", fontSize=9.5, leading=13.5, textColor=MUTED),
    "h1": ParagraphStyle("h1", fontName="Body-Bold", fontSize=22, leading=27, textColor=INK, spaceAfter=6),
    "h2": ParagraphStyle("h2", fontName="Body-Bold", fontSize=15, leading=19, textColor=INK, spaceBefore=10, spaceAfter=4),
    "step": ParagraphStyle("step", fontName="Body", fontSize=10.5, leading=15, textColor=INK, spaceBefore=8, spaceAfter=4),
    "eyebrow": ParagraphStyle("eyebrow", fontName="Body-Bold", fontSize=9, leading=12, textColor=BRAND),
    "cell": ParagraphStyle("cell", fontName="Body", fontSize=9.5, leading=12.5, textColor=INK),
    "cellb": ParagraphStyle("cellb", fontName="Body-Bold", fontSize=9.5, leading=12.5, textColor=INK),
    "toc": ParagraphStyle("toc", fontName="Body", fontSize=11, leading=17, textColor=INK, leftIndent=22, firstLineIndent=-22),
}

# ---------------------------------------------------------------- screenshots with numbered markers

MARK = (79, 63, 214)


def annotate(shot):
    source = os.path.join(HERE, shot["file"])
    image = Image.open(source).convert("RGB")
    draw = ImageDraw.Draw(image, "RGBA")
    font = ImageFont.truetype(os.path.join(FONT_DIR, "Carlito-Bold.ttf"), 26)
    shown = 0
    shot["numbers"] = {}
    for original, box in enumerate(shot["marks"], start=1):
        x0, y0 = max(3, box["x"] - 5), max(3, box["y"] - 5)
        x1, y1 = min(image.width - 3, box["x"] + box["w"] + 5), min(image.height - 3, box["y"] + box["h"] + 5)
        if x1 - x0 < 6 or y1 - y0 < 6:
            print(f"note: marker {original} of {shot['file']} is off-screen; left out")
            continue
        shown += 1
        number = shot["numbers"][original] = shown
        draw.rounded_rectangle([x0, y0, x1, y1], radius=9, outline=MARK + (255,), width=4, fill=MARK + (22,))
        cx, cy, r = max(20, x0), max(20, y0), 17
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=MARK + (255,), outline=(255, 255, 255, 255), width=3)
        draw.text((cx, cy + 1), str(number), font=font, fill=(255, 255, 255, 255), anchor="mm")
    target = os.path.join(ANN, os.path.basename(shot["file"]).replace(".png", ".jpg"))
    image.save(target, quality=86, optimize=True)
    return target


SHOTS = {}
for name in sorted(os.listdir(os.path.join(HERE, "meta"))):
    meta = json.load(open(os.path.join(HERE, "meta", name)))
    for shot in meta["shots"]:
        SHOTS[f"{meta['slug']}/{shot['id']}"] = shot

CONTENT_WIDTH = A4[0] - 2 * 18 * mm


def picture(key, width=CONTENT_WIDTH):
    shot = SHOTS[key]
    path = annotate(shot)
    height = width * 900 / 1440
    image = RLImage(path, width=width, height=height)
    frame = Table([[image]], colWidths=[width + 2])
    frame.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.6, LINE), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    return frame


def n(number):
    """A placeholder for marker `number`, resolved per screenshot (markers that were off-screen are left out)."""
    return f"[[M{number}]]"


def resolve(text, shot):
    import re
    numbers = shot.get("numbers", {}) if shot else {}
    def swap(match):
        shown = numbers.get(int(match.group(1)))
        return f'<font name="Body-Bold" color="#4f3fd6">({shown})</font>' if shown else ""
    return re.sub(r" ?\[\[M(\d+)\]\]", lambda m: (" " + swap(m)) if swap(m) else "", text)


# ---------------------------------------------------------------- the guide's content

CHAPTERS = [
    {
        "slug": "1-build", "title": "Build your first agent flow", "video": "AgentCreator-Demo-1-Build-a-flow.mp4",
        "intro": "A flow is a set of steps on a canvas. A message comes in at <b>Start</b>, moves along the connections, and the last step answers. This chapter builds an <b>Order help desk</b> that sends refund requests to one reply and everything else to another. It needs no model key, so you can follow it straight after signing up.",
        "tasks": [
            ("Create your account", [
                ("signup", f"Open {APP_URL} and select <b>Sign in</b>, then the <b>Create account</b> tab. Enter your name {n(1)}, work email {n(2)} and a password of at least 10 characters {n(3)}, then select <b>Create account</b>. Your own workspace is created straight away."),
            ]),
            ("Find your way around the builder", [
                ("builder", f"The builder has three parts: the step library on the left {n(1)}, the canvas in the middle {n(2)}, and the test chat on the right {n(3)}. The icons down the far left open your Flows, Templates, Credentials, Document stores, Tools, Assistants, Evaluations, Team and Executions."),
            ]),
            ("Start a new flow and name it", [
                ("new-flow", f"Select <b>New flow</b> {n(1)}. It starts with a Start step and an Agent. Type a name in the box at the top {n(2)}, for example <i>Order help desk</i>."),
                ("delete-agent", f"This flow answers without a model, so remove the Agent: select it on the canvas {n(1)}, then the red <b>Delete node</b> button in its settings {n(2)}."),
            ]),
            ("Add a Condition that picks a branch", [
                ("condition", f"Select <b>Condition</b> in the library {n(1)}. In its settings, name it <i>Mentions a refund?</i> and set the rule: value {n(2)} is <code>{{{{ input }}}}</code> (the message), operation {n(3)} is <b>Contains</b>, and the value to compare {n(4)} is <i>refund</i>. Add more conditions for more branches; anything that matches none follows <b>else</b>."),
            ]),
            ("Add the replies", [
                ("replies", f"Select <b>Direct Reply</b> {n(1)} twice. Name one <i>Refund reply</i> and the other <i>General reply</i>, and write each answer in <b>Reply message</b> {n(2)}. Variables in double braces are filled in when it runs: <code>{{{{ question }}}}</code> repeats what the person asked."),
            ]),
            ("Lay out and connect the steps", [
                ("arranged", "Drag each step by its title to arrange the flow from left to right. Scroll to zoom, and use the buttons at the bottom left to zoom or fit the whole flow on screen."),
                ("connected", f"Connect the steps by dragging from the dot on a step's right edge to the dot on the next step's left edge: Start to the Condition, the Condition's first branch {n(1)} to <i>Refund reply</i>, and <b>else</b> {n(2)} to <i>General reply</i>."),
            ]),
            ("Check, save and test", [
                ("validate", f"Select <b>Validate</b> {n(1)}. It lists anything missing, such as an unconnected step or a model without a key; <i>Ready to run</i> means the flow is complete."),
                ("saved", f"Select <b>Save flow</b> {n(1)} (or press Ctrl+S / ⌘S). The badge next to the name shows <i>All changes saved</i>."),
                ("chat-refund", f"Open <b>Test chat</b> and type a message in the box {n(1)}, then press Enter. A message with the word <i>refund</i> takes the refund branch; the green dots on the canvas show the steps that ran, and <b>Ran 3 steps</b> opens the details."),
                ("chat-general", "Any other message follows <b>else</b> and gets the general reply, with the question filled in."),
            ]),
        ],
    },
    {
        "slug": "2-organise", "title": "Organise flows and use templates", "video": "AgentCreator-Demo-2-Organise-and-templates.mp4",
        "intro": "The <b>Flows</b> page lists every agent flow and assistant in the workspace. Group them with categories, find them with search, copy and export them, and start new ones from templates.",
        "tasks": [
            ("Open your flows", [
                ("list", f"Select the grid icon at the top of the left-hand menu. Each card {n(1)} shows the flow's steps and when it was last changed, with buttons for conversations, rename, categories, duplicate, save as template, export and delete."),
            ]),
            ("Label flows with categories", [
                ("categories", f"Select the tag button on a flow. Type categories separated by commas {n(1)}, for example <i>Support, Customer</i>, then <b>Save categories</b> {n(2)}. Categories already used on other flows are offered with one click."),
            ]),
            ("Duplicate and rename a flow", [
                ("duplicate", f"The copy button makes a private copy named <i>(copy)</i> {n(1)}. Copies start without an API key, so they are safe to experiment on. Use the pencil button to rename; the flow's ID, and so its API and widget, stay the same."),
            ]),
            ("Filter, search and switch views", [
                ("filter", f"Select a category {n(1)} to show only its flows; select it again or <b>All</b> to show everything. The number shows how many flows use each one."),
                ("search", f"Search {n(1)} matches names, descriptions and categories."),
                ("table", f"The list button {n(1)} switches to a table with categories, steps and the last update; the grid button switches back. The page remembers your choice."),
            ]),
            ("Export a flow", [
                ("export", f"Select the download button {n(1)} to save the flow as a JSON file {n(2)}. Credentials are left out; whoever imports it (Import JSON at the top) picks their own keys."),
            ]),
            ("Save a flow as a template, and start from one", [
                ("save-template", f"Select the bookmark button on a flow. Check the name {n(1)}, describe what it does {n(2)}, add use cases to filter by, then <b>Save template</b> {n(3)}."),
                ("preview", f"Open <b>Templates</b>. Filter by use case, then select <b>Preview</b> on a template to see its steps {n(1)}. Built-in templates cover routing, approvals, extraction, RAG, SQL, delegation and multi-agent patterns."),
                ("yours", f"Templates you saved are under <b>Yours</b> {n(1)}."),
                ("from-template", f"<b>Use template</b> copies it into a new flow {n(1)} and opens it on the canvas. Pick your own model key on its Agent steps, then save."),
            ]),
        ],
    },
    {
        "slug": "3-deploy", "title": "Deploy and share a flow", "video": "AgentCreator-Demo-3-Deploy-and-share.mp4",
        "intro": "Every flow can be called from your own app through the API, embedded as a chat widget, served to MCP clients, or shared as a public chat page. All of it is set in the flow's <b>Configuration</b>, the sliders button in the builder's top bar.",
        "tasks": [
            ("Decide who can call the flow", [
                ("config", f"Open the flow and select <b>Configuration</b>. The <b>Security</b> tab {n(1)} sets access: assign an API key so only your apps can call the flow, or make it public."),
                ("public", f"Turn on <b>Make public</b> {n(1)} so the widget and the chatbot page work without a key. Turn on <b>Rate limit</b> {n(2)} to cap messages per caller, for example 30 every 60 seconds, with the message people see when they hit it."),
                ("domains", f"Under <b>Allowed domains</b> {n(1)}, list the sites that may embed the chat, one per line. Requests from other sites are refused."),
            ]),
            ("Set up the chat experience", [
                ("chat-options", f"In the <b>Chat</b> tab, add starter prompts {n(1)} {n(2)}: suggestions people can click before their first message. Turn on <b>Chat feedback</b> {n(3)} to show thumbs up and down on each answer."),
                ("widget", f"Under <b>Widget and chatbot page</b>, set the title {n(1)}, the welcome message {n(2)} and the colour {n(3)}. You can also set the input placeholder, a footer link and the launcher icon."),
                ("saved", f"Select <b>Save configuration</b> {n(1)}. Changes apply at once."),
            ]),
            ("Copy the code for your app", [
                ("code-curl", f"The <b>Use in your app</b> tab has ready-to-paste code {n(1)} for cURL, JavaScript, Python and the TypeScript SDK, filled in with this flow's address and your key."),
                ("code-embed", f"<b>Embed widget</b> {n(1)} gives the snippet {n(2)} for a chat bubble or a full-page chat on your site. <b>MCP server</b> gives the settings for Claude Desktop and other MCP clients."),
            ]),
            ("Share the public chatbot page", [
                ("public-link", f"A public flow without a key gets its own page {n(1)}. Share the link with anyone."),
                ("chatbot-page", "The page shows your title, welcome message and starter prompts."),
                ("chatbot-chat", f"People click a starter prompt or type in the box {n(1)}. Answers come from your flow."),
                ("feedback", f"With chat feedback on, each answer has thumbs up and down {n(1)}. Ratings appear in the flow's Conversations."),
            ]),
        ],
    },
    {
        "slug": "4-knowledge", "title": "Keys, knowledge, tools and assistants", "video": "AgentCreator-Demo-4-Knowledge-and-tools.mp4",
        "intro": "Agents need a model key to think, knowledge to answer from, and tools to act. Each workspace keeps its own, and every flow in the workspace can use them.",
        "tasks": [
            ("Add your model key", [
                ("resources", f"Select the key icon in the left-hand menu. <b>Credentials</b> {n(1)} hold model and service keys, <b>Variables</b> {n(2)} hold reusable values, and <b>API keys</b> {n(3)} let your apps call your flows."),
                ("credential", f"Name the credential {n(1)}, choose the provider {n(2)} (OpenAI, Azure OpenAI, Anthropic, Google, Langfuse, LangSmith or an HTTP key) and paste the key {n(3)}. Select <b>Save credential</b>. It is encrypted, never shown again, and offered on every Agent and LLM step."),
            ]),
            ("Add a variable", [
                ("variable", f"In <b>Variables</b>, enter a name {n(1)} and a value {n(2)}, then <b>Save variable</b>. Use it in any prompt or message as <code>{{{{ $vars.support_email }}}}</code>."),
            ]),
            ("Create an API key for your apps", [
                ("api-key", f"In <b>API keys</b>, name the key after the app that will use it {n(1)} and select <b>Create key</b>. Copy it straight away: it is shown only once. Then assign it to a flow in the flow's Configuration."),
            ]),
            ("Give agents your documents", [
                ("store", f"Select the database icon for <b>Document stores</b>. Name the store {n(1)}, describe it, and select <b>Create store</b> {n(2)}. Tick <i>Semantic search</i> to search by meaning with your OpenAI key; without it, stores rank by keywords."),
                ("preview", f"Select the store, then choose a source: a file, a web page, or <b>Plain text</b> {n(1)}. Paste the text {n(2)}, check the splitter settings, and select <b>Preview chunks</b> {n(3)} to see how it will be cut up."),
                ("processed", f"Select <b>Process and upsert</b>. The document appears under <b>Loaders</b> {n(1)} with its chunk count. Processing runs in the background, so large files keep going if you leave the page."),
                ("search", f"Type a question under <b>Retrieval query</b> {n(1)} and select <b>Search</b> to see the chunks an agent would read. Attach the store to an Agent step or a Retriever step to use it."),
            ]),
            ("Create and test a tool", [
                ("tool", f"Select the wrench icon for <b>Tools</b>. Choose the type {n(1)}: a custom HTTP tool, a sandboxed JavaScript tool, or a remote MCP server. Give it a name {n(2)} and a description the model will read, the HTTPS endpoint {n(3)}, and its inputs {n(4)}. Select <b>Save tool</b>."),
                ("tool-test", f"Under <b>Test call</b>, enter sample arguments {n(1)} and select <b>Run test</b> {n(2)} to see the response. Enable the tool on an Agent step to let it call it."),
            ]),
            ("Build an assistant from a form", [
                ("assistant", f"Select the robot icon for <b>Assistants</b>. Name it {n(1)}, choose the model and your key {n(2)}, and write its instructions {n(3)}. Further down, pick the document stores and tools it may use and the conversation starters."),
                ("assistant-saved", f"Select <b>Save assistant</b>. It appears in the list {n(1)}, can be tried on the right, and works with the API, widget and MCP like any flow."),
            ]),
        ],
    },
    {
        "slug": "5-monitor", "title": "Monitor, review and evaluate", "video": "AgentCreator-Demo-5-Monitor-and-evaluate.mp4",
        "intro": "See every run in detail, read real conversations, send traces to your analytics tool, and measure answer quality with evaluations before and after you change a flow.",
        "tasks": [
            ("Inspect runs in Executions", [
                ("executions", f"Select the clock icon for <b>Executions</b>. The list {n(1)} shows every run from the test chat, API, widget and MCP, with its state, steps and time. Filter by flow, state, session or date."),
                ("execution-detail", f"Select a run to open it {n(1)}: each step's input, output and timing, the branch a Condition took, tool calls and sources. Export it as JSON or delete it from here."),
            ]),
            ("Read conversations and feedback", [
                ("conversations", f"On the Flows page, select a flow's speech-bubble button. Pick a conversation to read the transcript {n(1)}, with each answer's rating and a link to its execution. Filter by source, feedback or date, or export everything."),
            ]),
            ("Send traces to Langfuse or LangSmith", [
                ("analytics", f"In the flow's <b>Configuration</b>, open <b>Analytics</b>. Turn on Langfuse {n(1)} or LangSmith {n(2)}, pick the credential you saved for it, and select <b>Send a test trace</b> to check it. Every run is then sent with a span per step; a slow or failing provider never affects the run."),
            ]),
            ("Evaluate a flow", [
                ("dataset", f"Select the flask icon for <b>Evaluations</b>, then <b>Datasets</b> and <b>New dataset</b>. <b>Import CSV</b> {n(1)} reads a file with <i>input</i> and <i>expected</i> columns (or type rows in). Name the dataset {n(2)} and select <b>Save dataset</b>."),
                ("new-run", f"In <b>Runs</b>, choose the flow {n(1)} and the dataset {n(2)}, then the checks: <b>Contains expected</b> {n(3)}, <b>Matches pattern</b> {n(4)}, exact match, valid JSON, or an <b>LLM judge</b> that grades each answer against your criteria. Select <b>Start run</b>."),
                ("results", f"The run works through every row in the background. The summary {n(1)} shows how many rows passed every check, each check's pass rate and the time per row; below it, each row's answer with a tick or cross per check and why it failed."),
                ("compare", f"After changing the flow or the checks, run again and choose the earlier run under <b>Compare with an earlier run</b> {n(1)}. The summary {n(2)} counts rows that now pass or now fail, and <b>Changed</b> shows just those rows."),
            ]),
        ],
    },
    {
        "slug": "6-team", "title": "Teams, workspaces and your plan", "video": "AgentCreator-Demo-6-Team-and-admin.mp4",
        "intro": "Work with others in shared workspaces, each person with a role, and keep separate workspaces for teams or clients. Owners also manage single sign-on and the plan.",
        "tasks": [
            ("Open the Team page", [
                ("team", f"Select the people icon for <b>Team</b>. It lists your workspaces {n(1)} and the members of the current one {n(2)} with their roles and when they joined."),
            ]),
            ("Invite a teammate", [
                ("invite", f"Under <b>Invite people</b>, enter their email {n(1)}, choose a role {n(2)} and select <b>Create invite link</b>. Copy the link {n(3)} and send it to them; it works once, for that email, for 7 days. Open invites are listed below and can be revoked."),
                ("roles", f"Roles {n(1)}: <b>Admin</b> manages keys and people, <b>Editor</b> builds and runs flows, <b>Viewer</b> can look but not change anything. Change a member's role from the members list."),
            ]),
            ("Work in several workspaces", [
                ("workspaces", f"Under <b>Your workspaces</b> {n(1)}, type a name and select <b>Create</b>. Each workspace has its own flows, keys, document stores, tools and members."),
                ("switcher", f"Switch between workspaces from the menu at the top of the builder {n(1)}. It also links to Team and to Plan and usage."),
            ]),
            ("Set up single sign-on (owners, Business plan)", [
                ("sso", f"Under <b>Single sign-on</b> {n(1)}, copy the redirect URI into your identity provider, then enter its issuer URL {n(2)}, client ID and secret. Add your email domain and verify it with a DNS TXT record. Turn on <b>Require SSO</b> to make everyone at that domain sign in through it; the owner keeps a password as a fallback."),
            ]),
            ("Review activity and secure your account", [
                ("audit", f"<b>Activity</b> {n(1)} lists who changed members, roles, invites, keys, credentials and settings, and when (admins and owners)."),
                ("account", f"Under <b>Your account</b>, enter your current password {n(1)} and a new one {n(2)} to change it. <b>Sign out everywhere else</b> {n(3)} ends every other session, for example on a lost laptop."),
            ]),
            ("Check your plan and usage", [
                ("billing", f"Open <b>Plan and usage</b> from the workspace menu. Usage {n(1)} shows this month's messages and evaluation runs, seats, workspaces and flows against the plan's limits; the plans {n(2)} compare Free, Pro and Business."),
            ]),
        ],
    },
]

ROLES = [
    ("See flows, runs, conversations and evaluations", "✓", "✓", "✓", "✓"),
    ("Build, change, run and delete flows", "✓", "✓", "✓", ""),
    ("Document stores, tools, variables, templates", "✓", "✓", "✓", ""),
    ("Run evaluations", "✓", "✓", "✓", ""),
    ("Use credentials on steps", "✓", "✓", "✓", ""),
    ("Add or remove credentials and API keys", "✓", "✓", "", ""),
    ("Invite people and change roles", "✓", "✓", "", ""),
    ("Rename the workspace, read the activity log", "✓", "✓", "", ""),
    ("Plan, single sign-on, delete the workspace", "✓", "", "", ""),
]

FAQ = [
    ("Do I need a model key to try it?", "No. Flows built from Start, Condition, Direct Reply, HTTP and Custom Function steps run without one, as in chapter 1. Agent, LLM and Condition Agent steps need your own OpenAI, Anthropic, Google or Azure OpenAI key, added in Credentials."),
    ("Where are my keys stored?", "Credentials are encrypted before they are stored and are never sent back to the browser. API keys for your apps are stored as one-way hashes and shown only once, when created."),
    ("How do I put a flow on my website?", "Make it public (or protect it with allowed domains), then copy the Embed widget snippet from Configuration > Use in your app. For server-side calls, assign an API key and use the cURL, JavaScript, Python or SDK code."),
    ("Can an agent pause for a person to approve?", "Yes. Add a Human Input step. The run pauses with Proceed and Reject buttons in the chat, the widget and the API, and continues with the reviewer's answer."),
    ("Why did an evaluation row fail?", "Open the run and look at the row: each check shows a tick or a cross, and a failed check says why. Select Steps to open the execution and see what each step did."),
    ("How do I add someone to my workspace?", "Team > Invite people creates a link for their email and role. They open it, sign in or create an account with that email, and join."),
    ("What happens if Langfuse or LangSmith is down?", "Nothing visible: traces are sent after the answer, in the background. The Analytics tab shows whether the last trace arrived."),
]


# ---------------------------------------------------------------- layout

def header_footer(canvas, doc):
    canvas.saveState()
    width, height = A4
    canvas.setFont("Body-Bold", 9)
    canvas.setFillColor(MUTED)
    canvas.drawString(18 * mm, height - 11 * mm, "Agent Creator usage guide")
    canvas.setFont("Body", 9)
    canvas.drawRightString(width - 18 * mm, height - 11 * mm, f"{APP_URL}  ·  {doc.page}")
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.6)
    canvas.line(18 * mm, height - 13.5 * mm, width - 18 * mm, height - 13.5 * mm)
    canvas.restoreState()


def cover(canvas, doc):
    width, height = A4
    canvas.saveState()
    canvas.setFillColor(HexColor("#3b30a6"))
    canvas.rect(0, 0, width, height, stroke=0, fill=1)
    canvas.setFillColor(HexColor("#5a49e6"))
    canvas.circle(width * 0.95, -20, 330, stroke=0, fill=1)
    canvas.setFillColor(HexColor("#4a3cc9"))
    canvas.circle(-40, height + 30, 230, stroke=0, fill=1)
    # Logo mark
    canvas.setFillColor(white)
    canvas.roundRect(22 * mm, height - 48 * mm, 15 * mm, 15 * mm, 4 * mm, stroke=0, fill=1)
    canvas.setFillColor(BRAND)
    cx, cy, outer, inner = 29.5 * mm, height - 40.5 * mm, 4.6 * mm, 1.3 * mm
    star = canvas.beginPath()
    import math
    for i in range(8):
        radius = outer if i % 2 == 0 else inner
        angle = math.pi / 2 + i * math.pi / 4
        point = (cx + radius * math.cos(angle), cy + radius * math.sin(angle))
        star.moveTo(*point) if i == 0 else star.lineTo(*point)
    star.close()
    canvas.drawPath(star, stroke=0, fill=1)
    canvas.setFillColor(white)
    canvas.setFont("Body-Bold", 20)
    canvas.drawString(41 * mm, height - 43 * mm, "Agent Creator")
    canvas.setFont("Body-Bold", 44)
    canvas.drawString(22 * mm, height - 100 * mm, "Usage guide")
    canvas.setFont("Body", 15)
    canvas.setFillColor(HexColor("#dedaff"))
    canvas.drawString(22 * mm, height - 112 * mm, "Build · Organise · Deploy · Knowledge and tools · Monitor and evaluate · Teams")
    text = canvas.beginText(22 * mm, height - 132 * mm)
    text.setFont("Body", 13)
    text.setFillColor(white)
    text.setLeading(19)
    for line in ["A step-by-step walkthrough of Agent Creator, the visual builder for AI agent",
                 "flows, with screenshots from the live app and numbered markers on every step."]:
        text.textLine(line)
    canvas.drawText(text)
    canvas.setFillColor(HexColor("#2c247f"))
    canvas.roundRect(22 * mm, 40 * mm, width - 44 * mm, 36 * mm, 5 * mm, stroke=0, fill=1)
    canvas.setFillColor(HexColor("#b9b2ff"))
    canvas.setFont("Body-Bold", 10)
    canvas.drawString(30 * mm, 66 * mm, "TRY IT YOURSELF")
    canvas.setFillColor(white)
    canvas.setFont("Body-Bold", 17)
    canvas.drawString(30 * mm, 57 * mm, f"https://{APP_URL}")
    canvas.setFont("Body", 11.5)
    canvas.drawString(30 * mm, 48.5 * mm, "Sign in → Create account → build your first flow. No credit card or model key needed to start.")
    canvas.setFont("Body", 9.5)
    canvas.setFillColor(HexColor("#cfcaff"))
    canvas.drawString(22 * mm, 24 * mm, "Screenshots recorded on 15 November 2026 on the live app, in a new workspace.")
    canvas.restoreState()


def table(rows, widths, header=True, centre_from=None):
    tick = lambda cell: '<font name="Sym" color="#4f3fd6">✓</font>' if cell == "✓" else str(cell)
    data = [[Paragraph(tick(cell), S["cellb" if header and r == 0 else "cell"]) for cell in row] for r, row in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1 if header else 0)
    style = [("GRID", (0, 0), (-1, -1), 0.5, LINE), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]
    if header:
        style.append(("BACKGROUND", (0, 0), (-1, 0), BRAND_SOFT))
    if centre_from is not None:
        style.append(("ALIGN", (centre_from, 0), (-1, -1), "CENTER"))
    t.setStyle(TableStyle(style))
    return t


def build():
    path = os.path.join(OUT, "AgentCreator-Usage-Guide.pdf")
    doc = BaseDocTemplate(path, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=20 * mm, bottomMargin=15 * mm,
                          title="Agent Creator usage guide", author="Agent Creator", subject="How to use Agent Creator")
    frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="body")
    doc.addPageTemplates([PageTemplate(id="cover", frames=[frame], onPage=cover), PageTemplate(id="page", frames=[frame], onPage=header_footer)])
    story = [NextPageTemplate("page"), PageBreak()]

    # Contents
    story.append(Paragraph("What's inside", S["h1"]))
    entries = ["Getting started", "Who can do what"] + [chapter["title"] for chapter in CHAPTERS] + ["Videos", "Questions and answers"]
    details = {chapter["title"]: "; ".join(task for task, _ in chapter["tasks"]) for chapter in CHAPTERS}
    for index, entry in enumerate(entries, start=1):
        story.append(Paragraph(f'<font name="Body-Bold" color="#4f3fd6">{index}</font>&nbsp;&nbsp;&nbsp;<b>{entry}</b>', S["toc"]))
        if entry in details:
            story.append(Paragraph(details[entry][0].lower() + details[entry][1:] if False else details[entry], ParagraphStyle("tocd", parent=S["muted"], leftIndent=22, spaceAfter=4)))
    story.append(Spacer(1, 8))
    story.append(Paragraph("Numbered markers such as <font name=\"Body-Bold\" color=\"#4f3fd6\">(1)</font> in the text match the numbered circles on each screenshot.", S["muted"]))
    story.append(PageBreak())

    # Getting started
    section = 1
    story.append(Paragraph(f"{section} · Getting started", S["h1"]))
    story.append(Paragraph("Agent Creator runs in any modern browser. Build agent flows on a canvas, test them in a chat, and share them as an API, a chat widget, an MCP server or a public page.", S["body"]))
    for line in [
        f"1. Open <b>{APP_URL}</b>. You can try the canvas straight away, before signing up.",
        "2. Select <b>Sign in</b>, then <b>Create account</b>. Enter your name, email and a password of at least 10 characters. Your own workspace is created at once.",
        "3. Build on the canvas (chapter 1). To use AI models, add your own model key in <b>Credentials</b> (chapter 4).",
        "4. Move around with the icons on the far left of the builder, and switch workspaces from the menu next to the logo.",
    ]:
        story.append(Paragraph(line, ParagraphStyle("li", parent=S["body"], leftIndent=12, firstLineIndent=-12, spaceBefore=3)))
    story.append(Spacer(1, 8))
    story.append(Paragraph("Where things are", S["h2"]))
    story.append(table([
        ["Menu icon", "Opens", "What it is for"],
        ["Grid", "Flows", "Every flow and assistant: categories, search, copy, export, conversations"],
        ["Layout", "Templates", "Built-in and saved templates to start a flow from"],
        ["Key", "Credentials, variables and API keys", "Model and service keys, reusable values, keys for your apps"],
        ["Database", "Document stores", "Knowledge your agents search: files, web pages and text"],
        ["Wrench", "Tools", "HTTP, JavaScript and MCP actions agents can call"],
        ["Robot", "Assistants", "Single-agent assistants built from a form"],
        ["Flask", "Evaluations", "Datasets and scored runs to measure answer quality"],
        ["People", "Team", "Workspaces, members, invites, SSO, activity, your account"],
        ["Clock", "Executions", "Every run with each step's input, output and timing"],
    ], [24 * mm, 48 * mm, CONTENT_WIDTH - 72 * mm]))
    story.append(PageBreak())

    section += 1
    story.append(Paragraph(f"{section} · Who can do what", S["h1"]))
    story.append(Paragraph("Each person has one role in each workspace. The owner is the person who created it and whose plan it uses.", S["body"]))
    story.append(Spacer(1, 8))
    story.append(table([["Task", "Owner", "Admin", "Editor", "Viewer"], *ROLES], [CONTENT_WIDTH - 4 * 22 * mm, 22 * mm, 22 * mm, 22 * mm, 22 * mm], centre_from=1))
    story.append(Spacer(1, 10))
    story.append(Paragraph("Plans", S["h2"]))
    story.append(table([
        ["", "Free", "Pro", "Business"],
        ["Messages a month", "500", "20,000", "200,000"],
        ["Seats / workspaces", "2 / 1", "10 / 3", "50 / 20"],
        ["Flows per workspace", "10", "100", "1,000"],
        ["Evaluation runs a month", "5", "200", "2,000"],
        ["Single sign-on", "", "", "✓"],
    ], [CONTENT_WIDTH - 3 * 30 * mm, 30 * mm, 30 * mm, 30 * mm], centre_from=1))
    story.append(Spacer(1, 4))
    story.append(Paragraph("The plan belongs to the workspace owner and covers all of their workspaces. Monthly counts start again on the 1st.", S["muted"]))
    story.append(PageBreak())

    for chapter in CHAPTERS:
        section += 1
        story.append(Paragraph(chapter["title"].upper(), S["eyebrow"]))
        story.append(Paragraph(f"{section} · {chapter['title']}", S["h1"]))
        story.append(Paragraph(chapter["intro"], S["body"]))
        story.append(Spacer(1, 4))
        story.append(Paragraph(f"Video: <b>{chapter['video']}</b>", S["muted"]))
        story.append(Paragraph("Tasks in this chapter: " + "; ".join(f"{i}. {task}" for i, (task, _) in enumerate(chapter["tasks"], start=1)) + ".", S["muted"]))
        for task_number, (task, steps) in enumerate(chapter["tasks"], start=1):
            heading = Paragraph(f"How to {task_number} · {task}", S["h2"])
            for step_number, (shot, text) in enumerate(steps, start=1):
                key = f"{chapter['slug']}/{shot}"
                block = [heading] if step_number == 1 else []
                image = picture(key) if key in SHOTS else None
                if key not in SHOTS:
                    print(f"note: no screenshot {key}")
                block.append(Paragraph(f'<font name="Body-Bold" color="#4f3fd6">Step {step_number}.</font> {resolve(text, SHOTS.get(key))}', S["step"]))
                if image:
                    block.append(image)
                story.append(KeepTogether(block))
        story.append(PageBreak())

    section += 1
    story.append(Paragraph(f"{section} · Videos", S["h1"]))
    story.append(Paragraph("Each chapter has a short video with captions for every step, recorded on the live app. They are in the <b>docs/demo</b> folder of the repository.", S["body"]))
    story.append(Spacer(1, 8))
    story.append(table([["Video", "Shows"], ["AgentCreator-Demo-Full-Tour.mp4", "All six chapters, one after another"]] + [[chapter["video"], "; ".join(task for task, _ in chapter["tasks"])] for chapter in CHAPTERS], [78 * mm, CONTENT_WIDTH - 78 * mm]))
    story.append(Spacer(1, 14))

    section += 1
    story.append(Paragraph(f"{section} · Questions and answers", S["h1"]))
    for question, answer in FAQ:
        story.append(KeepTogether([Paragraph(f"<b>{question}</b>", ParagraphStyle("q", parent=S["body"], spaceBefore=8)), Paragraph(answer, S["body"])]))

    doc.build(story)
    return path


if __name__ == "__main__":
    print(build())
