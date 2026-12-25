import { env } from "./config.js";
import { createApp } from "./app.js";

const app = await createApp();

app.listen(env.port, env.host, () => {
  console.log(`Twiggy Genie server listening on http://${env.host}:${env.port}`);
});
