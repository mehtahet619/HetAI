import {
  credentials,
  Metadata,
  type ChannelCredentials,
  type Client,
  type ClientDuplexStream,
} from "@grpc/grpc-js";
import * as grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";
import type { Server } from "node:http";
import path from "node:path";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { validatePcm16 } from "./pcm-audio";
import { hosted, isHostedOrigin, hostedOrigins, validSocketProtocols } from "./mobile-access";

export const NEMOTRON_ASR_MODEL = "nvidia/nemotron-3.5-asr-streaming-0.6b";

const defaultFunctionId = "bb0837de-8c7b-481f-9ec8-ef5663e9c1fa";
const protoDir = path.join(process.cwd(), "server", "proto");
const definition = protoLoader.loadSync(path.join(protoDir, "riva_asr.proto"), {
  includeDirs: [protoDir],
  keepCase: true,
  defaults: true,
  oneofs: true,
});

interface RecognitionResponse {
  results?: Array<{
    alternatives?: Array<{ transcript?: string }>;
    is_final?: boolean;
  }>;
}

interface RecognitionRequest {
  streaming_config?: {
    config: {
      encoding: number;
      sample_rate_hertz: number;
      language_code: string;
      max_alternatives: number;
      enable_automatic_punctuation: boolean;
    };
    interim_results: boolean;
  };
  audio_content?: Buffer;
}

interface RivaClient extends Client {
  streamingRecognize(metadata?: Metadata): ClientDuplexStream<RecognitionRequest, RecognitionResponse>;
}

interface RivaPackage {
  nvidia: {
    riva: {
      asr: {
        RivaSpeechRecognition: new (address: string, channelCredentials: ChannelCredentials) => RivaClient;
      };
    };
  };
}

const rivaPackage = grpc.loadPackageDefinition(definition) as unknown as RivaPackage;
const RivaSpeechRecognition = rivaPackage.nvidia.riva.asr.RivaSpeechRecognition;

function pcmBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(new Uint8Array(data));
}

function upstreamError(error: Error & { code?: number }): string {
  if (error.code === 16) return "NVIDIA rejected the API key. Check NVIDIA_API_KEY.";
  if (error.code === 5) return "NVIDIA could not find this ASR endpoint. Check NVIDIA_ASR_FUNCTION_ID.";
  if (error.code === 8) return "NVIDIA API capacity or trial quota was exceeded. Try again later.";
  return "NVIDIA transcription failed. Check the API key, internet connection, and NVIDIA service status.";
}

export function isNvidiaAsrConfigured(): boolean {
  return Boolean(process.env.NVIDIA_API_KEY?.trim());
}

export function attachNvidiaAsrGateway(server: Server): WebSocketServer {
  const allowedOrigins = new Set(["http://127.0.0.1:5173", "http://localhost:5173", "file://", "null"]);
  const sockets = new WebSocketServer({
    noServer: true,
    ...(hosted ? { handleProtocols: () => "hetai", maxPayload: 64 * 1024 } : {}),
  });
  server.on("upgrade", (request, connection, head) => {
    const origin = request.headers.origin;
    const allowed = hosted
      ? request.url === "/api/transcribe/stream" && isHostedOrigin(origin, request.headers.host)
        && validSocketProtocols(request.headers["sec-websocket-protocol"], process.env.HETAI_ACCESS_TOKEN)
      : request.url?.split("?")[0] === "/api/transcribe/stream" && (!origin || allowedOrigins.has(origin));
    if (!allowed) {
      connection.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      connection.destroy();
      return;
    }
    sockets.handleUpgrade(request, connection, head, socket => sockets.emit("connection", socket, request));
  });
  sockets.on("connection", socket => {
    const apiKey = process.env.NVIDIA_API_KEY?.trim();
    if (!apiKey) {
      socket.send(JSON.stringify({ type: "error", error: "Set NVIDIA_API_KEY in the server environment." }));
      socket.close(1008, "NVIDIA API key is missing");
      return;
    }

    const endpoint = process.env.NVIDIA_ASR_GRPC_SERVER?.trim() || "grpc.nvcf.nvidia.com:443";
    const functionId = process.env.NVIDIA_ASR_FUNCTION_ID?.trim() || defaultFunctionId;
    const language = process.env.NVIDIA_ASR_LANGUAGE?.trim() || "en-US";
    const client = new RivaSpeechRecognition(endpoint, credentials.createSsl());
    const metadata = new Metadata();
    metadata.set("function-id", functionId);
    metadata.set("authorization", `Bearer ${apiKey}`);
    const call = client.streamingRecognize(metadata);
    let ended = false;

    const send = (event: Record<string, unknown>) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
    };
    const closeProvider = () => {
      if (ended) return;
      ended = true;
      call.cancel();
      client.close();
    };
    const fail = (message: string, error?: Error & { code?: number }) => {
      if (ended) return;
      if (error) console.error("NVIDIA ASR streaming RPC failed:", hosted ? error.code : error);
      send({ type: "error", error: error ? upstreamError(error) : message });
      socket.close(1011, "NVIDIA transcription failed");
      closeProvider();
    };

    call.on("data", response => {
      for (const result of response.results || []) {
        const text = result.alternatives?.[0]?.transcript?.trim();
        if (text) send({ type: result.is_final ? "transcript" : "partial", text });
      }
    });
    call.on("error", error => fail("", error));
    call.on("end", () => {
      if (!ended && socket.readyState === WebSocket.OPEN) {
        send({ type: "error", error: "NVIDIA ended the transcription stream." });
        socket.close(1011, "NVIDIA transcription stream ended");
      }
      closeProvider();
    });

    call.write({
      streaming_config: {
        config: {
          encoding: 1,
          sample_rate_hertz: 16000,
          language_code: language,
          max_alternatives: 1,
          enable_automatic_punctuation: true,
        },
        interim_results: true,
      },
    });
    send({ type: "ready", model: NEMOTRON_ASR_MODEL });

    socket.on("message", (data, isBinary) => {
      if (!isBinary) {
        fail("The transcription stream requires binary PCM audio.");
        return;
      }
      const audio = pcmBuffer(data);
      try {
        validatePcm16(audio);
      } catch (error) {
        fail(error instanceof Error ? error.message : "Invalid PCM audio.");
        return;
      }
      if (audio.length > 64 * 1024) {
        fail("The PCM audio chunk exceeds the allowed size.");
        return;
      }
      call.write({ audio_content: audio });
      if (call.writableLength > 1024 * 1024) {
        fail("NVIDIA transcription is falling behind; the audio stream was stopped.");
      }
    });

    socket.on("close", closeProvider);
    socket.on("error", error => {
      console.error("Local transcription socket failed:", hosted ? error.name : error);
      closeProvider();
    });
  });
  return sockets;
}
