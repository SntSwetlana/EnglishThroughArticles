import { AsyncLocalStorage } from "node:async_hooks";
import { timingSafeEqual } from "node:crypto";
import { Bot, Context, GrammyError, InlineKeyboard } from "grammy";
import { assignedLesson, makeLessonAssignment } from "./lesson-link.cjs";

const cabinet = "https://homeworks-lac.vercel.app/ielts/index.html";
type Publication = { id: string; name: string };
type Lesson = { id: string; title: string; publication: string; band: string; date?: string; reading?: "january" | "course"; audioOnly?: boolean };
type Catalog = { publications: Publication[]; bands: string[]; lessons: Lesson[]; readings?: Lesson[] };
function publicationOrder({ date }: Lesson): number {
  const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date ?? "");
  return parts ? Number(parts[3] + parts[2] + parts[1]) : 0;
}
const fallbackCatalog: Catalog = {
  bands: ["5.5", "6.0", "6.5", "7.0", "8.0", "9.0"],
  publications: [
    { id: "economist", name: "The Economist" },
    { id: "new-scientist", name: "New Scientist" },
    { id: "psychology-now", name: "Psychology Now" },
    { id: "wsj", name: "The Wall Street Journal" },
    { id: "new-yorker", name: "The New Yorker" },
  ],
  lessons: [
    { id: "talk-yourself-sleepy", title: "Talk Yourself Sleepy", publication: "psychology-now", band: "5.5" },
    { id: "trust-your-instincts", title: "When to Trust Your Instincts", publication: "psychology-now", band: "5.5" },
    { id: "why-we-fall-for-fads", title: "Why We Fall for Fads", publication: "psychology-now", band: "5.5" },
    { id: "hengdian-film-studios", title: "Everyone’s a star in China’s Hollywood", publication: "economist", band: "6.0", date: "17/12/2026" },
    { id: "panettone-christmas", title: "How Italian panettone became a British Christmas staple", publication: "economist", band: "6.0", date: "17/12/2026" },
    { id: "family-gold-loans", title: "Indians are borrowing against their family gold", publication: "economist", band: "6.0", date: "17/12/2026" },
    { id: "food-on-the-table", title: "How long should you leave food on the table?", publication: "economist", band: "6.0", date: "17/12/2026" },
    { id: "cold-cap-study", title: "Cooling the head may treat depression", publication: "new-scientist", band: "7.0", date: "12/12/2026" },
    { id: "blade-runner-review", title: "Put to the test", publication: "new-scientist", band: "7.0", date: "12/12/2026" },
    { id: "new-lunar-race", title: "The 21st-century space race", publication: "new-scientist", band: "7.0", date: "12/12/2026" },
    { id: "el-nino-heat-budget", title: "El Niño will slow Earth's warming", publication: "new-scientist", band: "8.0", date: "12/12/2026" },
    { id: "deep-earth-mysteries", title: "Mysteries of the deep Earth", publication: "new-scientist", band: "8.0", date: "12/12/2026" },
    { id: "film-personalities", title: "People prefer films that mirror their personalities", publication: "economist", band: "6.0", date: "10/12/2026" },
    { id: "tolkien", title: "Why J.R.R. Tolkien never goes out of date", publication: "economist", band: "8.0", date: "10/12/2026" },
    { id: "diana-revenge", title: "The price of Princess Diana’s revenge", publication: "economist", band: "7.0", date: "10/12/2026" },
    { id: "china-university-access", title: "China shelters its universities and their staff from outsiders", publication: "economist", band: "6.0", date: "10/12/2026" },
    { id: "china-visa-free-travel", title: "China is opening up to the world, 30 days at a time", publication: "economist", band: "6.0", date: "10/12/2026" },
    { id: "fury-joshua-showdown", title: "The long-awaited Fury-Joshua showdown closes a golden chapter", publication: "economist", band: "6.0", date: "10/12/2026" },
    { id: "wild-dogs", title: "Why African wild dogs walk 4,000km", publication: "economist", band: "6.0", date: "03/12/2026" },
  ],
};
const idPattern = /^[a-z0-9][a-z0-9-]{0,31}$/;
const promptCode = /^Lesson code: ([a-z0-9][a-z0-9-]{0,31})$/m;
const verifiedUpdate = new AsyncLocalStorage<boolean>();
let cachedCatalog: { data: Catalog; expires: number } | undefined;

async function loadCatalog(): Promise<Catalog> {
  if (cachedCatalog && cachedCatalog.expires > Date.now()) return cachedCatalog.data;
  try {
    const response = await fetch(new URL("catalog.js", cabinet), { signal: AbortSignal.timeout(2500) });
    if (!response.ok) return cachedCatalog?.data ?? fallbackCatalog;
    const source = await response.text();
    const data = JSON.parse(source.replace(/^\s*window\.ieltsCatalog\s*=\s*/, "").replace(/;\s*$/, "")) as Catalog;
    if (!Array.isArray(data.publications) || !Array.isArray(data.bands) || !Array.isArray(data.lessons) ||
        !data.publications.every(item => typeof item?.id === "string" && idPattern.test(item.id) && typeof item.name === "string") ||
        !data.bands.every(band => typeof band === "string" && /^(?:[1-8]\.[05]|9\.0)$/.test(band)) ||
        !data.lessons.every(item => typeof item?.id === "string" && idPattern.test(item.id) && typeof item.title === "string"
          && data.publications.some(source => source.id === item.publication) && data.bands.includes(item.band))) {
      return cachedCatalog?.data ?? fallbackCatalog;
    }
    const readings = Array.isArray(data.readings) ? data.readings.filter(item => item && !item.audioOnly &&
      typeof item.id === "string" && idPattern.test(item.id) && typeof item.title === "string" &&
      (item.reading === "january" || item.reading === "course") &&
      data.publications.some(source => source.id === item.publication) && data.bands.includes(item.band)) : [];
    const published = { ...data, lessons: [...data.lessons, ...readings] };
    cachedCatalog = { data: published, expires: Date.now() + 60000 };
    return published;
  } catch {
    return cachedCatalog?.data ?? fallbackCatalog;
  }
}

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

function isLessonAdmin(ctx: Context): boolean {
  const user = privateUser(ctx);
  return user !== undefined && String(user) === process.env.IELTS_LINK_ADMIN_ID?.trim();
}

export function addIeltsMenuLinks(ctx: Context, keyboard: InlineKeyboard): InlineKeyboard {
  if (ctx.chat?.type === "private") {
    if (keyboard.inline_keyboard[keyboard.inline_keyboard.length - 1]?.length) keyboard.row();
    keyboard.webApp("Open IELTS library", cabinet);
    const psychology = new URL(cabinet);
    psychology.searchParams.set("publication", "psychology-now");
    psychology.searchParams.set("band", "5.5");
    keyboard.row().webApp("Psychology Now · IELTS 5.5", psychology.href);
    const grammar = new URL(cabinet);
    grammar.searchParams.set("grammar", "b1-plus");
    keyboard.row().webApp("Grammar B1+", grammar.href);
    grammar.searchParams.set("grammar", "b2");
    keyboard.webApp("Grammar B2", grammar.href);
    grammar.searchParams.set("grammar", "b2-plus");
    keyboard.row().webApp("Grammar B2+", grammar.href);
    grammar.searchParams.set("grammar", "c1");
    keyboard.webApp("Grammar C1", grammar.href);
    if (isLessonAdmin(ctx)) keyboard.row().text("Create student link", "il:menu");
  }
  return keyboard;
}

async function showPicker(ctx: Context, text: string, keyboard: InlineKeyboard) {
  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, { reply_markup: keyboard });
      return;
    } catch (error) {
      if (error instanceof GrammyError && error.description.includes("message is not modified")) return;
      if (!(error instanceof GrammyError) || error.error_code !== 400) throw error;
    }
  }
  await ctx.reply(text, { reply_markup: keyboard });
}

async function showPublications(ctx: Context, catalog: Catalog) {
  const keyboard = new InlineKeyboard();
  for (const publication of catalog.publications) keyboard.text(publication.name, "il:p:" + publication.id).row();
  await showPicker(ctx, "Choose a publication to create a student link.", keyboard);
}

async function issueStudentLink(ctx: Context, studentId: string, lesson: Lesson) {
  const assignment = makeLessonAssignment(studentId, lesson.id);
  if (!assignment) {
    await ctx.reply("Personal lesson links are temporarily unavailable.");
    return;
  }
  const url = `https://t.me/${ctx.me.username}?start=${assignment}`;
  await ctx.reply(`${lesson.title} · IELTS ${lesson.band}\n\n${url}\n\nCopy and send this link to your student.`, {
    link_preview_options: { is_disabled: true },
    reply_markup: {
      inline_keyboard: [
        [{ text: "Copy student link", copy_text: { text: url } }],
        [{ text: "Create another link", callback_data: "il:menu" }],
      ],
    },
  });
}

export async function showLessonAdminHome(ctx: Context): Promise<boolean> {
  if (!isLessonAdmin(ctx)) return false;
  await ctx.reply("English Through Articles", {
    reply_markup: addIeltsMenuLinks(ctx, new InlineKeyboard().text("Browse articles", "articles")),
  });
  return true;
}

export function registerLessonCommands(bot: Bot) {
  bot.command("ielts", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    await ctx.reply("IELTS Academic Library", { reply_markup: addIeltsMenuLinks(ctx, new InlineKeyboard()) });
  });

  bot.command("myid", (ctx) => {
    const user = privateUser(ctx);
    if (user) return ctx.reply(`Telegram ID: ${user}`);
  });

  bot.command("lessonlink", async (ctx) => {
    if (!isLessonAdmin(ctx)) return;
    const catalog = await loadCatalog();
    const args = ctx.match.trim();
    if (!args) return showPublications(ctx, catalog);
    const match = /^(?:Telegram ID:\s*)?([1-9]\d{0,15})\s+([a-z0-9][a-z0-9-]{0,31})$/i.exec(args);
    const lesson = catalog.lessons.find(item => item.id === match?.[2].toLowerCase());
    if (!match || !lesson) return ctx.reply("Use /lessonlink to choose a lesson, or /lessonlink <Telegram ID> <lesson code>.");
    return issueStudentLink(ctx, match[1], lesson);
  });

  bot.callbackQuery(/^il:/, async (ctx) => {
    if (!isLessonAdmin(ctx)) return;
    await ctx.answerCallbackQuery();
    const catalog = await loadCatalog();
    const [, action, id, band] = ctx.callbackQuery.data.split(":");
    if (action === "menu") return showPublications(ctx, catalog);
    if (action === "l") {
      const lesson = catalog.lessons.find(item => item.id === id);
      if (!lesson) return showPublications(ctx, catalog);
      return ctx.reply(`${lesson.title} · IELTS ${lesson.band}\n\nReply with the student's Telegram ID or paste their /myid reply.\n\nLesson code: ${lesson.id}`, {
        reply_markup: { force_reply: true, input_field_placeholder: "Telegram ID" },
      });
    }
    const publication = catalog.publications.find(item => item.id === id);
    if (!publication) return showPublications(ctx, catalog);
    if (action === "p") {
      const keyboard = new InlineKeyboard();
      for (const level of catalog.bands) {
        const total = catalog.lessons.filter(item => item.publication === publication.id && item.band === level).length;
        keyboard.text(`IELTS ${level} · ${total}`, `il:b:${publication.id}:${level}`).row();
      }
      keyboard.text("‹ Publications", "il:menu");
      return showPicker(ctx, publication.name + "\n\nChoose an IELTS level.", keyboard);
    }
    if (action !== "b" || !catalog.bands.includes(band)) return showPublications(ctx, catalog);
    const lessons = catalog.lessons.filter(item => item.publication === publication.id && item.band === band)
      .sort((a, b) => publicationOrder(b) - publicationOrder(a));
    const keyboard = new InlineKeyboard();
    for (const lesson of lessons) keyboard.text(lesson.title, "il:l:" + lesson.id).row();
    keyboard.text("‹ IELTS levels", "il:p:" + publication.id).text("‹ Publications", "il:menu");
    const hint = lessons.length ? "Choose an article." : "No articles are available at this level yet.";
    return showPicker(ctx, `${publication.name} · IELTS ${band}\n\n${hint}`, keyboard);
  });

  bot.on("message:text", async (ctx, next) => {
    if (!isLessonAdmin(ctx) || ctx.message.text.startsWith("/")) return next();
    const prompt = ctx.message.reply_to_message;
    if (prompt?.from?.id !== ctx.me.id || !prompt.text?.includes("Reply with the student's Telegram ID")) return next();
    const code = promptCode.exec(prompt.text)?.[1];
    if (!code) return next();
    const student = /^(?:Telegram ID:\s*)?([1-9]\d{0,15})$/i.exec(ctx.message.text.trim())?.[1];
    const lesson = (await loadCatalog()).lessons.find(item => item.id === code);
    if (!lesson) return ctx.reply("This lesson is unavailable. Use /lessonlink to choose another.");
    if (!student) return ctx.reply("Reply to the lesson prompt with the numeric Telegram ID or the full /myid reply.");
    return issueStudentLink(ctx, student, lesson);
  });
}

export async function replyWithAssignedLesson(ctx: Context, payload: string): Promise<void> {
  const user = privateUser(ctx);
  if (!user) return;
  const id = assignedLesson(payload, user);
  const lesson = id && (await loadCatalog()).lessons.find(item => item.id === id);
  if (!lesson) {
    await ctx.reply("This personal link opens only for the Telegram account it was assigned to. Use /myid in this chat to check the ID you gave your teacher.");
    return;
  }
  const url = new URL(cabinet);
  url.searchParams.set(lesson.reading ? "reading" : "lesson", lesson.id);
  url.searchParams.set("assignment", payload);
  await ctx.reply(`${lesson.title} · IELTS ${lesson.band}`, { reply_markup: new InlineKeyboard().webApp(lesson.reading ? "Open article" : "Open lesson", url.href) });
}
