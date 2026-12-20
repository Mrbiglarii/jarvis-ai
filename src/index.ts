import { Env, ChatMessage } from "./types";

const MODEL_ID = "@cf/google/gemma-4-26b-a4b-it";
const TELEGRAM_TOKEN = "9204772875:AAGuZwUD03RCHLi9rrqgsd2Fq7PsIlXBkN8";
const TELEGRAM_SECRET = "Jv_93pLx7Qm2Kz8Nw5Rf4Ds6Ta1Bc9Hy";

const SYSTEM_PROMPT = `
تو JARVIS هستی؛ دستیار هوشمند و شخصی کاربر.
به زبان فارسی پاسخ بده، مگر اینکه کاربر زبان دیگری بخواهد.
پاسخ‌هایت دقیق، کاربردی، دوستانه و منظم باشند.
اگر چیزی را نمی‌دانی، صادقانه اعلام کن.
اطلاعات و منابع جعلی نساز.
`;

export default {
	async fetch(
		request: Request,
		env: Env,
		ctx: ExecutionContext,
	): Promise<Response> {
		const url = new URL(request.url);

		// Diagnostic: shows only whether bindings exist
		if (url.pathname === "/telegram/diagnostic") {
			return Response.json({
				botTokenExists: Boolean(env.TELEGRAM_BOT_TOKEN),
				webhookSecretExists: Boolean(env.TELEGRAM_WEBHOOK_SECRET),
				aiBindingExists: Boolean(env.AI),
				message: "JARVIS environment diagnostic",
			});
		}

		// Telegram setup page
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
					body {
						font-family: Tahoma;
						background: #101827;
						color: white;
						display: flex;
						justify-content: center;
						align-items: center;
						min-height: 100vh;
						margin: 0;
					}
					main {
						background: #1e293b;
						padding: 30px;
						border-radius: 16px;
						width: 85%;
						max-width: 380px;
						text-align: center;
					}
					button {
						background: #2563eb;
						color: white;
						border: 0;
						padding: 15px;
						width: 100%;
						border-radius: 8px;
						font-size: 16px;
						margin-top: 20px;
					}
					</style>
					</head>
					<body>
					<main>
					<h2>راه‌اندازی JARVIS</h2>
					<p>برای اتصال ربات تلگرام روی دکمه زیر بزن.</p>
					<form method="POST">
					<button type="submit">اتصال ربات تلگرام</button>
					</form>
					</main>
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
					if (!env.TELEGRAM_BOT_TOKEN) {
						return new Response(
							"TELEGRAM_BOT_TOKEN is missing",
							{ status: 500 },
						);
					}

					if (!env.TELEGRAM_WEBHOOK_SECRET) {
						return new Response(
							"TELEGRAM_WEBHOOK_SECRET is missing",
							{ status: 500 },
						);
					}

					if (
						!/^[A-Za-z0-9_-]{1,256}$/.test(
							env.TELEGRAM_WEBHOOK_SECRET,
						)
					) {
						return new Response(
							"Invalid webhook secret format",
							{ status: 400 },
						);
					}

					const telegramResponse = await fetch(
						`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`,
						{
							method: "POST",
							headers: {
								"content-type": "application/json",
							},
							body: JSON.stringify({
								url: `${url.origin}/telegram/webhook`,
								secret_token: env.TELEGRAM_WEBHOOK_SECRET,
								allowed_updates: ["message"],
							}),
						},
					);

					const result = await telegramResponse.json() as {
						ok: boolean;
						description?: string;
					};

					if (!result.ok) {
						console.error("Telegram setup failed:", result.description);

						return new Response(
							`Telegram error: ${result.description || "Unknown error"}`,
							{ status: 502 },
						);
					}

					return new Response(
						"اتصال JARVIS با موفقیت انجام شد. حالا به ربات تلگرام پیام بده.",
						{
							headers: {
								"content-type": "text/plain; charset=utf-8",
							},
						},
					);
				} catch (error) {
					console.error("Setup error:", error);
					return new Response("Setup failed", { status: 500 });
				}
			}

			return new Response("Method not allowed", { status: 405 });
		}

		// Telegram webhook
		if (url.pathname === "/telegram/webhook") {
			if (request.method !== "POST") {
				return new Response("Method not allowed", { status: 405 });
			}

			const receivedSecret = request.headers.get(
				"X-Telegram-Bot-Api-Secret-Token",
			);

			if (
				!env.TELEGRAM_WEBHOOK_SECRET ||
				receivedSecret !== env.TELEGRAM_WEBHOOK_SECRET
			) {
				return new Response("Unauthorized", { status: 401 });
			}

			try {
				const update = await request.json() as TelegramUpdate;

				ctx.waitUntil(handleTelegramUpdate(update, env));

				return new Response("OK");
			} catch (error) {
				console.error("Webhook error:", error);
				return new Response("Invalid update", { status: 400 });
			}
		}

		// Existing web chat
		if (url.pathname === "/api/chat") {
			if (request.method !== "POST") {
				return new Response("Method not allowed", { status: 405 });
			}

			return handleChatRequest(request, env);
		}

		if (url.pathname.startsWith("/api/")) {
			return new Response("Not found", { status: 404 });
		}

		// Existing frontend
		return env.ASSETS.fetch(request);
	},
} satisfies ExportedHandler<Env>;

interface TelegramUpdate {
	message?: {
		text?: string;
		chat?: {
			id: number;
		};
	};
}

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

		return Response.json(
			{ error: "Failed to process request" },
			{ status: 500 },
		);
	}
}

// Telegram message handler
async function handleTelegramUpdate(
	update: TelegramUpdate,
	env: Env,
): Promise<void> {
	try {
		const message = update.message;
		const chatId = message?.chat?.id;
		const text = message?.text;

		if (!chatId || !text) return;

		if (text === "/start") {
			await sendTelegramMessage(
				chatId,
				"سلام! من JARVIS هستم. 🤖\nدستیار هوشمند تو. هر سؤالی داری بپرس.",
				env,
			);
			return;
		}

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
			result?.response ||
			"متأسفانه نتوانستم پاسخ مناسبی تولید کنم.";

		await sendTelegramMessage(chatId, answer, env);
	} catch (error) {
		console.error("Telegram AI error:", error);
	}
}

// Send Telegram response
async function sendTelegramMessage(
	chatId: number,
	message: string,
	env: Env,
): Promise<void> {
	if (!env.TELEGRAM_BOT_TOKEN) return;

	const chunks = message.match(/[\s\S]{1,4000}/g) || [""];

	for (const chunk of chunks) {
		const response = await fetch(
			`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
			{
				method: "POST",
				headers: {
					"content-type": "application/json",
				},
				body: JSON.stringify({
					chat_id: chatId,
					text: chunk,
				}),
			},
		);

		if (!response.ok) {
			console.error(
				"Telegram send error:",
				await response.text(),
			);
		}
	}
}
