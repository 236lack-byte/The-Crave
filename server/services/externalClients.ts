import dotenv from "dotenv";
import { Resend } from "resend";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

export const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

let gAI: GoogleGenAI | null = null;

export const getGeminiClient = () => {
  if (!gAI) {
    const key = process.env.GEMINI_API_KEY;
    if (key) {
      gAI = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build"
          }
        }
      });
    }
  }
  return gAI;
};
