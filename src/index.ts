import type { Env } from "./types";

const MODEL_ID = "@cf/google/gemma-4-26b-a4b-it";

const SYSTEM_PROMPT = `
You are JARVIS, a powerful personal AI assistant.
Always respond in Persian unless the user requests another language.
Be helpful, accurate, practical and concise.
`;

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number };
    text?: string;
  };
}

interface ModelResponse {
  response?: string;
}

async function telegramRequest(
  token: string,
  method: string,
  body: unknown
): Promise<any> {
  const response = await fetch(
    `https://api.telegram.org/bot${token}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }
  );

  const result = await response.json() as any;

  if (!response.ok || !result.ok) {
    throw new Error(result.description || `Telegram error: ${response.status}`);
  }

  return result;
}

async function sendMessage(
  env: Env,
  chatId: number,
  text: string
): Promise<void> {
  const chunks = text.match(/[\s\S]{1,4000}/g) || ["پاسخی دریافت نشد."];

  for (const chunk of chunks) {
    await telegramRequest(env.TELEGRAM_BOT_TOKEN, "sendMessage", {
      chat_id: chatId,
      text: chunk,
    });
  }
}

async function askAI(env: Env, prompt: string): Promise<string> {
  const result = await env.AI.run(MODEL_ID, {
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: prompt },
    ],
    max_tokens: 1500,
  }) as ModelResponse;

  return result.response?.trim() || "متأسفانه نتوانستم پاسخ تولید کنم.";
}

async function handleTelegramUpdate(
  update: TelegramUpdate,
  env: Env
): Promise<void> {
  const message = update.message;

  if (!message?.text || !message.chat?.id) return;

  const chatId = message.chat.id;
  const text = message.text.trim();

  try {
    if (text === "/start") {
      await sendMessage(
        env,
        chatId,
        "سلام! من JARVIS هستم. 🤖\nپیامت رو بفرست تا کمکت کنم."
      );
      return;
    }

    if (text === "/help") {
      await sendMessage(
        env,
        chatId,
        "من آماده‌ام!\nهر سؤالی داری بپرس."
      );
      return;
    }

    const answer = await askAI(env, text);
    await sendMessage(env, chatId, answer);
  } catch (error) {
    console.error("Telegram processing error:", error);

    await sendMessage(
      env,
      chatId,
      "در پردازش پیام مشکلی پیش آمد. لطفاً دوباره تلاش کن."
    ).catch(console.error);
  }
}

async function setupWebhook(
  request: Request,
  env: Env
): Promise<Response> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
    return Response.json(
      { ok: false, error: "Telegram secrets are missing." },
      { status: 500 }
    );
  }

  const url = new URL(request.url);
  const webhookUrl = `${url.origin}/telegram/webhook`;

  try {
    const result = await telegramRequest(
      env.TELEGRAM_BOT_TOKEN,
      "setWebhook",
      {
        url: webhookUrl,
        secret_token: env.TELEGRAM_WEBHOOK_SECRET,
        allowed_updates: ["message"],
      }
    );

    return Response.json({
      ok: true,
      webhook: webhookUrl,
      telegram: result,
    });
  } catch (error) {
    return Response.json(
      {
        ok: false,
        error: String(error),
      },
      { status: 502 }
    );
  }
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/telegram/diagnostic") {
  return Response.json({
    botTokenExists: Boolean(env.TELEGRAM_BOT_TOKEN),
    webhookSecretExists: Boolean(env.TELEGRAM_WEBHOOK_SECRET),
    aiBindingExists: Boolean(env.AI),
    availableBindings: Object.keys(env),
    message: "JARVIS detailed diagnostic"
  });
    }

    if (url.pathname === "/telegram/setup" && request.method === "GET") {
      return new Response(
        `<html><body style="font-family:sans-serif;text-align:center;padding:40px">
          <h2>JARVIS Telegram Setup</h2>
          <form method="POST">
            <button style="padding:15px 30px">Connect Telegram Bot</button>
          </form>
        </body></html>`,
        { headers: { "Content-Type": "text/html;charset=UTF-8" } }
      );
    }

    if (url.pathname === "/telegram/setup" && request.method === "POST") {
      return setupWebhook(request, env);
    }

    if (url.pathname === "/telegram/webhook" && request.method === "POST") {
      const receivedSecret = request.headers.get(
        "X-Telegram-Bot-Api-Secret-Token"
      );

      if (
        !env.TELEGRAM_WEBHOOK_SECRET ||
        receivedSecret !== env.TELEGRAM_WEBHOOK_SECRET
      ) {
        return new Response("Unauthorized", { status: 401 });
      }

      const update = await request.json() as TelegramUpdate;

      ctx.waitUntil(handleTelegramUpdate(update, env));

      return Response.json({ ok: true });
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      try {
        const body = await request.json() as {
          messages?: ChatMessage[];
        };

        const messages = body.messages || [];
        const prompt = messages
          .filter((m) => m.role !== "system")
          .map((m) => m.content)
          .join("\n");

        const answer = await askAI(env, prompt);

        return Response.json({
          response: answer,
        });
      } catch (error) {
        return Response.json(
          { error: String(error) },
          { status: 500 }
        );
      }
    }

    if (url.pathname === "/") {
      return Response.json({
        name: "JARVIS AI",
        status: "online",
        telegram: "/telegram/setup",
      });
    }

    return env.ASSETS.fetch(request);
  },
};
