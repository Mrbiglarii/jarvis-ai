
import { Env, ChatMessage } from "./types";

const MODEL_ID = "@cf/google/gemma-4-26b-a4b-it";

const SYSTEM_PROMPT = `
تو JARVIS هستی؛ دستیار هوشمند، دقیق و قابل اعتماد.
با کاربر به زبان فارسی صحبت کن، مگر اینکه زبان دیگری درخواست کند.
پاسخ‌هایت کاربردی، روشن و منظم باشند.
اگر پاسخ چیزی را نمی‌دانی، صادقانه بگو.
`;

export default {
	async fetch(
		request: Request,
		env: Env,
		ctx: ExecutionContext,
	): Promise<Response> {
		const url = new URL(request.url);

		// Telegram webhook
		if (url.pathname === "/telegram/webhook") {
			if (request.method !== "POST") {
				return new Response("Method not allowed", { status: 405 });
			}

			const secret = request.headers.get(
				"X-Telegram-Bot-Api-Secret-Token",
			);

			if (
				!env.TELEGRAM_WEBHOOK_SECRET ||
				secret !== env.TELEGRAM_WEBHOOK_SECRET
			) {
				return new Response("Unauthorized", { status: 401 });
			}

			try {
				const update = await request.json();
				ctx.waitUntil(handleTelegramUpdate(update, env));
				return new Response("OK");
			} catch {
				return new Response("Invalid request", { status: 400 });
			}
		}

		// Telegram webhook setup page
		if (url.pathname === "/telegram/setup") {
			if (request.method === "GET") {
				return new Response(
					`<!DOCTYPE html>
					<html lang="fa" dir="rtl">
					<head>
					<meta charset="UTF-8">
					<meta name="viewport" content="width=device-width, initial-scale=1">
					<title>JARVIS Setup</title>
					<style>
					body{font-family:tahoma;background:#101827;color:white;
					display:flex;justify-content:center;align-items:center;
					min-height:100vh;margin:0}
					form{background:#1e293b;padding:30px;border-radius:16px;
					width:85%;max-width:380px}
					input,button{box-sizing:border-box;width:100%;padding:14px;
					margin-top:15px;border:0;border-radius:8px}
					button{background:#2563eb;color:white;font-weight:bold}
					</style>
					</head>
					<body>
					<form method="POST">
					<h2>راه‌اندازی JARVIS</h2>
					<p>رمز امنیتی تلگرام را وارد کن:</p>
					<input name="secret" type="password" required
					placeholder="Webhook Secret">
					<button type="submit">اتصال ربات تلگرام</button>
					</form>
					</body>
					</html>`,
					{
						headers: {
							"content-type": "text/html; charset=utf-8",
						},
					},
				);
			}

			if (request.method === "POST") {
				try {
					const form = await request.formData();
					const secret = form.get("secret");

					if (
						typeof secret !== "string" ||
						!env.TELEGRAM_WEBHOOK_SECRET ||
						secret !== env.TELEGRAM_WEBHOOK_SECRET
					) {
						return new Response("رمز امنیتی اشتباه است.", {
							status: 401,
						});
					}

					if (!env.TELEGRAM_BOT_TOKEN) {
						return new Response("Bot token is missing.", {
							status: 500,
						});
					}

					const webhookUrl =
						`${url.origin}/telegram/webhook`;

					const response = await fetch(
						`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`,
						{
							method: "POST",
							headers: {
								"content-type": "application/json",
							},
							body: JSON.stringify({
								url: webhookUrl,
								secret_token: env.TELEGRAM_WEBHOOK_SECRET,
								allowed_updates: ["message"],
							}),
						},
					);

					const result = await response.json() as {
						ok?: boolean;
						description?: string;
					};

					if (!result.ok) {
						return new Response(
							`اتصال انجام نشد: ${result.description || "خطا"}`,
							{ status: 500 },
						);
					}

					return new Response(
						"اتصال با موفقیت انجام شد! حالا به ربات JARVIS در تلگرام پیام بده.",
						{
							headers: {
								"content-type": "text/plain; charset=utf-8",
							},
						},
					);
				} catch {
					return new Response("خطا در راه‌اندازی ربات.", {
						status: 500,
					});
				}
			}

			return new Response("Method not allowed", { status: 405 });
		}

		// Existing web chat API
		if (url.pathname === "/api/chat") {
			if (request.method !== "POST") {
				return new Response("Method not allowed", { status: 405 });
			}

			return handleChatRequest(request, env);
		}

		// Existing frontend
		return env.ASSETS.fetch(request);
	},
} satisfies ExportedHandler<Env>;

// Web chat handler
async function handleChatRequest(
	request: Request,
	env: Env,
): Promise<Response> {
	try {
		const body = await request.json() as {
			messages?: ChatMessage[];
		};

		const messages = body.messages || [];

		if (!messages.some((msg) => msg.role === "system")) {
			messages.unshift({
				role: "system",
				content: SYSTEM_PROMPT,
			});
		}

		const stream = await env.AI.run(
			MODEL_ID,
			{
				messages,
				max_tokens: 1024,
				stream: true,
			},
		);

		return new Response(stream as ReadableStream, {
			headers: {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-cache",
				connection: "keep-alive",
			},
		});
	} catch (error) {
		console.error("Web chat error:", error);

		return new Response(
			JSON.stringify({ error: "Failed to process request" }),
			{
				status: 500,
				headers: {
					"content-type": "application/json",
				},
			},
		);
	}
}

// Telegram update handler
async function handleTelegramUpdate(
	update: any,
	env: Env,
): Promise<void> {
	try {
		const message = update?.message;
		const chatId = message?.chat?.id;
		const text = message?.text;

		if (!chatId || !text) return;

		if (text === "/start") {
			await sendTelegramMessage(
				chatId,
				"سلام! من JARVIS هستم. دستیار هوشمند تو. 🤖\n\nهر سؤالی داری بپرس.",
				env,
			);
			return;
		}

		if (!env.TELEGRAM_BOT_TOKEN) return;

		const result = await env.AI.run(
			MODEL_ID,
			{
				messages: [
					{
						role: "system",
						content: SYSTEM_PROMPT,
					},
					{
						role: "user",
						content: text,
					},
				],
				max_tokens: 1024,
			},
		) as { response?: string };

		const answer =
			result?.response || "متأسفانه نتوانستم پاسخ مناسبی تولید کنم.";

		await sendTelegramMessage(
			chatId,
			answer.slice(0, 4000),
			env,
		);
	} catch (error) {
		console.error("Telegram error:", error);
	}
}

// Send Telegram message
async function sendTelegramMessage(
	chatId: number,
	text: string,
	env: Env,
): Promise<void> {
	if (!env.TELEGRAM_BOT_TOKEN) return;

	await fetch(
		`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
		{
			method: "POST",
			headers: {
				"content-type": "application/json",
			},
			body: JSON.stringify({
				chat_id: chatId,
				text,
			}),
		},
	);
}
