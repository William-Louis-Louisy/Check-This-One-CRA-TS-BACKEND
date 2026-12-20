import "dotenv/config";
import { validateRuntime } from "./config/runtime";
validateRuntime(process.env);
import { createApp } from "./http-app";
import { dataSource } from "./database/data-source";
export { dataSource } from "./database/data-source";
import cron from "node-cron";
import { deleteOldNotifications } from "./services/notification.services";

const app = createApp();
const port = process.env.PORT || 5000;

dataSource
  .initialize()
  .then(async () => {
    console.log("🟢 Connected to MySQL database!");
    app.listen(port, () => {
      console.log(`🟢 Server started on port ${port}`);
    });
    cron.schedule("0 0 * * *", deleteOldNotifications);
  })
  .catch((error) => {
    console.error("🔴 Error connecting to MySQL database!");
    process.exitCode = 1;
  });

