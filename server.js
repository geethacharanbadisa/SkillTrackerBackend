import dotenv from "dotenv";
dotenv.config();

import os from "node:os";

import express from "express";
import cors from "cors";
import mongoose from "mongoose";

import authRoutes from "./routes/authRoutes.js";
import taskRoutes from "./routes/taskRoutes.js";
import skillRoutes from "./routes/skillRoutes.js";
import resourceRoutes from "./routes/resourceRoutes.js";
import aiRoutes from "./routes/aiRoutes.js";
import mockInterviewRoutes from "./routes/mockInterviewRoutes.js";  // ← add this
import securityRoutes from "./routes/securityRoutes.js";

import apiLimiter from "./middleware/rateLimiter.js";
import { startArduino } from "./services/arduino.js";

const app = express();

app.use(cors());
app.use(express.json());

// After cors() and express.json() so CORS preflights never reach the limiter.
app.use("/api", apiLimiter);

// MongoDB
mongoose
  .connect(process.env.MONGO_URL)
  .then(() => console.log("MongoDB Connected"))
  .catch((err) => console.log("DB Error:", err));

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/tasks", taskRoutes);
app.use("/api/skills", skillRoutes);
app.use("/api/resources", resourceRoutes);
app.use("/api/ai-bot", aiRoutes);
app.use("/api/mock", mockInterviewRoutes);
app.use("/api/security", securityRoutes);

// Arduino alarm: connects in the background and never blocks or crashes the API.
startArduino();

function lanUrls(port) {
  const urls = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === "IPv4" && !entry.internal) {
        urls.push(`http://${entry.address}:${port}/api`);
      }
    }
  }
  return urls;
}

const PORT = process.env.PORT || 5000;
// No host argument, so it listens on all interfaces and phones on the LAN can reach it.
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);

  const urls = lanUrls(PORT);
  if (urls.length === 0) {
    console.log("No LAN address found; only http://localhost:" + PORT + "/api is reachable.");
  } else {
    for (const url of urls) console.log(`LAN: ${url}`);
  }
  console.log(`Set VITE_API_URL in the frontend .env.local to one of the URLs above.`);
});
