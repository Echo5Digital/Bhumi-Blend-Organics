import dotenv from "dotenv";
import { createApp } from "./app.js";
import { connectDb, disconnectDb } from "./config/db.js";
import { loadEnv } from "./config/env.js";
import { adoptLegacyAddresses } from "./services/addressBook.js";
import { createRazorpayGateway, describePayments } from "./services/payments.js";

dotenv.config({ quiet: true });

async function main() {
  const env = loadEnv();
  await connectDb(env.MONGODB_URI);
  console.log("Connected to MongoDB.");

  // Customers who saved a shipping / billing address before the address list existed: copy those into the list.
  // Never stops the server from starting; see services/addressBook.ts.
  try {
    const moved = await adoptLegacyAddresses();
    if (moved > 0) console.log(`Copied the saved addresses of ${moved} customer${moved === 1 ? "" : "s"} into their address list.`);
  } catch (error) {
    console.error("Could not copy the old saved addresses:", error instanceof Error ? error.message : error);
  }

  const payments = createRazorpayGateway(env);
  const app = createApp({ env, payments });
  const server = app.listen(env.PORT, () => {
    console.log(`Bhumi Blend API listening on http://localhost:${env.PORT}`);
    // Say right away whether Razorpay takes the keys in .env (test or live); never holds up or stops the server.
    void describePayments(payments, env).then((lines) => lines.forEach((line) => console.log(line)));
  });

  // Let in-flight requests finish before the host stops the process.
  const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down.`);
    server.close(async () => {
      await disconnectDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
