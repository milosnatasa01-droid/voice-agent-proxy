import express from "express";
import { WebSocketServer } from "ws";
import fetch from "node-fetch";

// 🔧 ENV VARS (UNEŠI TVOJE PODATKE)
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;   // ← ti unosiš svoj
const MAKE_WEBHOOK_URL = process.env.MAKE_WEBHOOK_URL; // ← unosiš svoj Make URL

const app = express();
app.use(express.json());

let clients = new Map();

// 🔊 Twilio WS Server (Media Streams)
const wss = new WebSocketServer({ noServer: true });

// Twilio handshake
wss.on("connection", async (ws, req) => {
    console.log("Twilio stream connected");

    // Connect to OpenAI Realtime
    const openaiWS = new WebSocket(
        "wss://api.openai.com/v1/realtime?model=gpt-4o-realtime-audio",
        {
            headers: {
                "Authorization": `Bearer ${OPENAI_API_KEY}`
            }
        }
    );

    openaiWS.on("open", () => {
        console.log("Connected to OpenAI Realtime");
    });

    // Twilio → OpenAI audio
    ws.on("message", (msg) => {
        try {
            const data = JSON.parse(msg);

            // Media payload from Twilio
            if (data.event === "media") {
                const audio = Buffer.from(data.media.payload, "base64");
                openaiWS.send(
                    JSON.stringify({
                        type: "input_audio_buffer.append",
                        audio
                    })
                );
            }

            if (data.event === "start") {
                console.log("Twilio stream started");
            }

        } catch (e) {
            console.error("Error parsing Twilio message", e);
        }
    });

    // OpenAI → Twilio audio
    openaiWS.on("message", async (response) => {
        try {
            const json = JSON.parse(response);

            // When OpenAI decides appointment is booked → send to Make
            if (json?.type === "event" && json?.event?.name === "appointment_booked") {
                await fetch(MAKE_WEBHOOK_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(json.event.data)
                });
            }

            // Speech output
            if (json?.type === "response.output_audio.delta") {
                const audioB64 = Buffer.from(json.audio, "binary").toString("base64");

                ws.send(
                    JSON.stringify({
                        event: "media",
                        media: { payload: audioB64 }
                    })
                );
            }

        } catch (err) {
            console.error("Error in OpenAI message", err);
        }
    });
});

// HTTP → upgrade → WS
const server = app.listen(3000, () => {
    console.log("Server running on port 3000");
});

server.on("upgrade", (req, socket, head) => {
    if (req.url === "/media") {
        wss.handleUpgrade(req, socket, head, (ws) => {
            wss.emit("connection", ws, req);
        });
    }
});


