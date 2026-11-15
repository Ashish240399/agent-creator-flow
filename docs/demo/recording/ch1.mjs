import { chapter, APP } from "./rec.mjs";
import { resetWorkspace } from "./reset.mjs";

export const CH1 = {
  slug: "1-build",
  label: "Build a flow",
  title: "Build your first agent flow",
  subtitle: "Drag steps onto the canvas, connect them, save, and test in the chat",
  steps: [
    { title: "Create your account", text: "Sign in, then Create account. Your own workspace is ready straight away, and you can try the canvas before signing up." },
    { title: "The builder", text: "Steps to add on the left, your flow in the middle, and a test chat on the right." },
    { title: "Start a new flow", text: "New flow gives you a Start step and an Agent. Name the flow at the top." },
    { title: "Remove a step you don't need", text: "Select the Agent, then Delete node in its settings. This flow answers without a model." },
    { title: "Add a Condition", text: "A Condition sends each message down a branch. Here: does the message mention a refund?" },
    { title: "Add the replies", text: "Two Direct Reply steps: one for refunds, one for everything else." },
    { title: "Arrange the canvas", text: "Drag steps by their title to lay the flow out from left to right." },
    { title: "Connect the steps", text: "Drag from a step's right-hand dot to the next step's left-hand dot." },
    { title: "Check and save", text: "Validate lists anything missing. Save flow keeps it in your workspace." },
    { title: "Test the refund branch", text: "Send a message in the test chat. The run takes the refund branch." },
    { title: "Test the other branch", text: "Anything without the word refund follows else and gets the general reply." },
  ],
};

export async function runCh1(options = {}) {
  const { signup, ...rest } = options;
  return chapter({ ...CH1, ...rest, signedIn: !signup, saveSession: Boolean(signup) }, async (d) => {
    const { page } = d;
    if (signup) {
      await page.goto(`${APP}/`);
      await page.getByRole("button", { name: "Sign in" }).waitFor();
      await d.sleep(2500);
      await d.begin();
      await d.step(1400);
      await d.click(page.getByRole("button", { name: "Sign in" }), { pause: 900 });
      await d.click(page.getByRole("tab", { name: "Create account" }), { pause: 600 });
      await d.type(page.locator("#auth-name"), signup.name);
      await d.type(page.locator("#auth-email"), signup.email);
      await d.type(page.locator("#auth-password"), signup.password, { delay: 30 });
      await d.shot("signup", { mark: [page.locator("#auth-name"), page.locator("#auth-email"), page.locator("#auth-password")] });
      await d.click(page.locator("form").getByRole("button", { name: "Create account" }), { pause: 3500 });
    } else {
      await page.goto(`${APP}/api/auth/me`);
      await resetWorkspace(page);
      await page.goto(`${APP}/`);
      await page.getByRole("button", { name: "New flow" }).first().waitFor();
      await d.sleep(1500);
      await d.begin();
      await d.step(1400);
    }
    await page.getByRole("button", { name: "New flow" }).first().waitFor();

    await d.step(2600);
    await d.move(page.getByRole("button", { name: /Choose a branch$/ }).first());
    await d.move(page.locator(".react-flow__pane"));
    await d.move(page.getByRole("tab", { name: /Test chat/ }).or(page.getByRole("button", { name: /^Test chat/ })).first());
    await d.shot("builder", { mark: [page.getByText("Agentflow nodes", { exact: false }).first(), page.locator(".react-flow__pane"), page.getByText("Try your agent")] });

    await d.step();
    await d.click(page.getByRole("button", { name: "New flow" }).first(), { pause: 1200 });
    await d.type(page.getByLabel("Flow name"), "Order help desk");
    await d.shot("new-flow", { mark: [page.getByRole("button", { name: "New flow" }).first(), page.getByLabel("Flow name")] });

    await d.step();
    await d.click(page.locator('.react-flow__node[data-id="agent-1"]'), { pause: 900 });
    await d.shot("delete-agent", { mark: [page.locator('.react-flow__node[data-id="agent-1"]'), page.getByRole("button", { name: "Delete node" }).first()] });
    await d.click(page.getByRole("button", { name: "Delete node" }).first(), { pause: 900 });

    await d.step();
    await d.click(page.getByRole("button", { name: /Choose a branch$/ }).first(), { pause: 1000 });
    await d.type(page.getByLabel("Node name"), "Mentions a refund?");
    await d.type(page.getByLabel("Value 2"), "refund");
    await d.shot("condition", { mark: [page.getByRole("button", { name: /Choose a branch$/ }).first(), page.getByLabel("Value 1"), page.getByLabel("Operation"), page.getByLabel("Value 2")] });

    await d.step();
    const replyButton = page.getByRole("button", { name: /Send a fixed response$/ }).first();
    await d.click(replyButton, { pause: 900 });
    await d.type(page.getByLabel("Node name"), "Refund reply");
    await d.type(page.locator("#node-reply"), "Sorry to hear that. Refunds go back to your card within 5 working days. Reply with your order number and we'll start it now.", { delay: 12 });
    await d.click(replyButton, { pause: 900 });
    await d.type(page.getByLabel("Node name"), "General reply");
    await d.type(page.locator("#node-reply"), "Thanks for your message! An agent will get back to you within the hour. You asked: {{ question }}", { delay: 12 });
    await d.shot("replies", { mark: [replyButton, page.locator("#node-reply")] });

    await d.step(1200);
    await d.click(page.getByRole("button", { name: "Zoom Out" }), { pause: 600 });
    const pane = await page.locator(".react-flow__pane").boundingBox();
    const ids = await page.locator(".react-flow__node").evaluateAll((els) => els.map((el) => el.getAttribute("data-id")));
    const conditionId = ids.find((id) => id.startsWith("condition"));
    const [refundId, generalId] = ids.filter((id) => id.startsWith("directReply"));
    const place = async (id, x, y) => {
      const node = page.locator(`.react-flow__node[data-id="${id}"]`);
      const box = await node.boundingBox();
      await d.drag({ x: Math.round(box.x + 60), y: Math.round(box.y + 22) }, { x: Math.round(pane.x + x + 60), y: Math.round(pane.y + y + 22) });
    };
    await place("start-1", 20, 250);
    await place(conditionId, 270, 250);
    await place(refundId, 525, 110);
    await place(generalId, 525, 400);
    await d.shot("arranged");

    await d.step(1200);
    const handle = (id, handleId) => page.locator(`.react-flow__node[data-id="${id}"] .react-flow__handle[data-handleid="${handleId}"]`);
    const connect = async (fromId, fromHandle, toId) => d.drag(await d.centre(handle(fromId, fromHandle)), await d.centre(handle(toId, "input")), { steps: 35 });
    await connect("start-1", "output", conditionId);
    await connect(conditionId, "condition-0", refundId);
    await connect(conditionId, "else", generalId);
    await d.sleep(600);
    await d.shot("connected", { mark: [handle(conditionId, "condition-0"), handle(conditionId, "else")] });

    await d.step(1000);
    await d.click(page.getByRole("button", { name: /^Validate/ }), { pause: 1500 });
    await d.shot("validate", { mark: [page.getByRole("button", { name: /^Validate/ })] });
    await page.keyboard.press("Escape");
    await d.click(page.getByRole("button", { name: /Save flow/ }).first(), { pause: 2500 });
    await d.shot("saved", { mark: [page.getByRole("button", { name: /Save flow/ }).first()] });

    await d.step(1000);
    await d.click(page.getByRole("tab", { name: /Test chat/ }).or(page.getByRole("button", { name: /^Test chat/ })).first(), { pause: 600 });
    const box = page.getByPlaceholder(/Message your agent/);
    await d.type(box, "Hi, I'd like a refund for order #1042 please.");
    await page.keyboard.press("Enter");
    await page.getByText("Refunds go back to your card", { exact: false }).last().waitFor();
    await d.sleep(2200);
    await d.shot("chat-refund", { mark: [box] });

    await d.step(1000);
    await d.type(box, "Where is my order? It hasn't arrived yet.");
    await page.keyboard.press("Enter");
    await page.getByText("An agent will get back to you", { exact: false }).last().waitFor();
    await d.sleep(2600);
    await d.shot("chat-general");
  });
}

if (process.argv[1].endsWith("ch1.mjs")) await runCh1({ record: process.argv.includes("--record") });
