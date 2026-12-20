import { createApp } from "./http-app";
import { dataSource } from "./database/data-source";
export { dataSource } from "./database/data-source";
import cron from "node-cron";
import { deleteOldNotifications } from "./services/notification.services";
require("dotenv").config();

const app = createApp();
const port = process.env.PORT || 5000;

dataSource
  .initialize()
  .then(async () => {
    console.log("🟢 Connected to MySQL database!");
    app.listen(port, () => {
      console.log(`🟢 Server started on port ${port}`);
    });
  })
  .catch((error) => {
    console.error("🔴 Error connecting to MySQL database!", error);
  });

// Run the notification deletion service every day at 00:00
cron.schedule("0 0 * * *", deleteOldNotifications);
