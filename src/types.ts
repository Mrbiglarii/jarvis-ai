export interface Env {
  AI: Ai;

  ASSETS: {
    fetch: (request: Request) => Promise<Response>;
  };

  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}
