import { AsyncLocalStorage } from "node:async_hooks";
import { timingSafeEqual } from "node:crypto";
import { Bot, Context, InlineKeyboard } from "grammy";
import { assignedLesson, makeLessonAssignment } from "./lesson-link.mjs";

const cabinet = "https://homeworks-lac.vercel.app/ielts/index.html";
const lessons = new Map([
  ["tolkien", "Why J.R.R. Tolkien never goes out of date · IELTS 8.0"],
  ["wild-dogs", "Why African wild dogs walk 4,000km · IELTS 6.0"],
]);
const verifiedUpdate = new AsyncLocalStorage<boolean>();

export function withLessonWebhook<T>(received: string | string[] | undefined, callback: () => T): T {
  const expected = process.env.IELTS_LINK_WEBHOOK_SECRET;
  const trusted = typeof received === "string" && typeof expected === "string" && expected.length > 0 &&
    Buffer.byteLength(received) === Buffer.byteLength(expected) &&
    timingSafeEqual(Buffer.from(received), Buffer.from(expected));
  return verifiedUpdate.run(trusted, callback);
}

function privateUser(ctx: Context): number | undefined {
  if (!verifiedUpdate.getStore() || ctx.chat?.type !== "private" || ctx.chat.id !== ctx.from?.id) return;
  return ctx.from.id;
}

export function registerLessonCommands(bot: Bot) {
  bot.command("myid", (ctx) => {
    const user = privateUser(ctx);
    if (user) return ctx.reply(`Telegram ID: ${user}`);
  });

  bot.command("lessonlink", async (ctx) => {
    const user = privateUser(ctx);
    if (!user || String(user) !== process.env.IELTS_LINK_ADMIN_ID?.trim()) return;

    const args = ctx.match.trim();
    const match = /^(?:Telegram ID:\s*)?([1-9]\d{0,15})\s+([a-z0-9][a-z0-9-]{0,31})$/i.exec(args);
    const lesson = match?.[2].toLowerCase();
    if (!match || !lesson || !lessons.has(lesson)) {
      return ctx.reply("Use /lessonlink <Telegram ID> <lesson code>.\n\nAvailable lessons:\n" +
        [...lessons.entries()].map(([code, title]) => `${code} — ${title}`).join("\n"));
    }

    const assignment = makeLessonAssignment(match[1], lesson);
    if (!assignment) return ctx.reply("Personal lesson links are temporarily unavailable.");
    const url = `https://t.me/${ctx.me.username}?start=${assignment}`;
    return ctx.reply(url + "\n\nCopy and send this link to your student.", {
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: [[{ text: "Copy student link", copy_text: { text: url } }]] },
    });
  });
}

export async function replyWithAssignedLesson(ctx: Context, payload: string): Promise<void> {
  const user = privateUser(ctx);
  if (!user) return;
  const lesson = assignedLesson(payload, user);
  const title = lesson && lessons.get(lesson);
  if (!lesson || !title) {
    await ctx.reply("This lesson link is unavailable for your Telegram account.");
    return;
  }
  const url = new URL(cabinet);
  url.searchParams.set("lesson", lesson);
  url.searchParams.set("assignment", payload);
  await ctx.reply(title, { reply_markup: new InlineKeyboard().webApp("Open lesson", url.href) });
}
