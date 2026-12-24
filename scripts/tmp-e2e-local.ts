import "dotenv/config";
import { spawn } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9335;
const SHOP = "cmrv83o3f000004jsf0m3r6zt";
const PHONE = "593967491847";

async function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaMariaDb(process.env.DATABASE_URL!) });
  const userDataDir = "C:\\Users\\Smart\\AppData\\Local\\Temp\\opencode\\chrome-e2e-local-" + Date.now();
  const chrome = spawn(CHROME, [
    "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDataDir}`,
    "--no-first-run", "--disable-gpu", "--window-size=400,800", "about:blank",
  ], { stdio: "ignore" });

  try {
    let target: any = null;
    for (let i = 0; i < 60; i++) {
      try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json() as any[]; target = list.find(t => t.type === "page"); if (target) break; } catch {}
      await sleep(250);
    }
    if (!target) throw new Error("No CDP target");
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((res, rej) => { ws.onopen = () => res(); ws.onerror = e => rej(e); });
    let nextId = 1; const pending = new Map<number, any>();
    ws.onmessage = ev => { const msg = JSON.parse(String(ev.data)); if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(JSON.stringify(msg.error))) : p.res(msg.result); } };
    const send = (method: string, params: any = {}) => new Promise<any>((res, rej) => { const id = nextId++; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.value;

    await send("Page.enable"); await send("Runtime.enable");
    await send("Page.navigate", { url: `http://localhost:3010/c/${SHOP}` });

    let ready = false;
    for (let i = 0; i < 160; i++) {
      if (await evaluate(`!!document.querySelector('#webchat-phone')`)) { ready = true; break; }
      await sleep(500);
    }
    console.log("ready phone input:", ready);
    if (!ready) { console.log((await evaluate(`document.body.innerText`)).slice(0, 500)); throw new Error("not ready"); }

    await evaluate(`(() => { const el = document.querySelector('#webchat-phone'); const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setter.call(el, '${PHONE}'); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(300);
    await evaluate(`document.querySelector('#webchat-phone').closest('form').requestSubmit()`);
    await sleep(4000);

    const customer = await prisma.barberCustomer.findFirst({ where: { barbershopId: SHOP, whatsapp: PHONE } });
    const visit = await prisma.barberVisit.findFirst({ where: { customerId: customer!.id, barbershopId: SHOP }, orderBy: { createdAt: "desc" } });
    console.log("created visit", visit?.id);
    const service = await prisma.barberService.findFirst({ where: { barbershopId: SHOP, isActive: true }, orderBy: { sortOrder: "asc" } });
    await prisma.barberVisit.update({ where: { id: visit!.id }, data: { status: "APPROVED", serviceId: service?.id || null, staffId: null } });
    await prisma.barberCustomer.update({ where: { id: customer!.id }, data: { sessionState: "AWAITING_STAFF" } });

    let found = false;
    for (let i = 0; i < 30; i++) {
      const count = await evaluate(`Array.from(document.querySelectorAll('button')).filter(b => b.textContent.includes('Dras Urich')).length`);
      if (count > 0) { found = true; console.log("staff cards rendered at iteration", i); break; }
      await sleep(500);
    }
    console.log("staff cards found:", found);
    if (!found) { console.log((await evaluate(`document.body.innerText`)).slice(-800)); throw new Error("staff cards missing"); }

    // click staff
    await evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Dras Urich')).click()`);
    await sleep(3500);
    console.log("after staff text tail:", (await evaluate(`document.body.innerText`)).slice(-400));

    let ratingReady = false;
    for (let i = 0; i < 20; i++) {
      if (await evaluate(`!!document.querySelector('button[aria-label="5 estrellas"]')`)) { ratingReady = true; break; }
      await sleep(400);
    }
    console.log("rating stars rendered:", ratingReady);
    if (ratingReady) {
      await evaluate(`document.querySelector('button[aria-label="5 estrellas"]').click()`);
      await sleep(200);
      await evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Enviar calificación')).click()`);
      await sleep(3500);
      console.log("review text present:", await evaluate(`document.body.innerText.includes('Escribir reseña en Google')`));
      console.log("final tail:", (await evaluate(`document.body.innerText`)).slice(-500));
    }

    const shot = await send("Page.captureScreenshot", { format: "png" });
    const fs = await import("node:fs");
    fs.writeFileSync("C:\\Users\\Smart\\AppData\\Local\\Temp\\opencode\\e2e-local-shot.png", Buffer.from(shot.data, "base64"));
    ws.close();
    await prisma.barberVisit.delete({ where: { id: visit!.id } }).catch(() => {});
    await prisma.barberCustomer.update({ where: { id: customer!.id }, data: { sessionState: "IDLE" } }).catch(() => {});
  } finally {
    chrome.kill();
    await prisma.$disconnect();
    await sleep(400);
  }
}
main().catch(e => { console.error(e); process.exit(1); });
