
export default function config() {
  const isHttps = window ? (window.location.protocol === "https:") : true;
const prefixHttp = (isHttps ? "https" : "http")+"://";
const prefixWs = (isHttps ? "wss" : "ws")+"://";


  // A phone on the LAN must contact the development machine for all three services.
  const host = process.env.NODE_ENV === "development" && /^(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(window.location.hostname)
    ? window.location.hostname : "localhost";

  return {
  "apiUrl": prefixHttp+(process.env.NEXT_PUBLIC_API_URL ?? `${host}:3001`),
  "authUrl": prefixHttp+(process.env.NEXT_PUBLIC_AUTH_URL ?? process.env.NEXT_PUBLIC_API_URL ?? `${host}:3004`),
  "websocketUrl": prefixWs+(process.env.NEXT_PUBLIC_WS_HOST ?? process.env.NEXT_PUBLIC_API_URL ?? `${host}:3002`)+'/wg',
  }
}