// The entry point on Vercel. vercel.json sends every /api/ address here.
import { api } from "../server/api.ts";

export const GET = api;
