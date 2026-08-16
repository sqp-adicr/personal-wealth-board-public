FROM node:22-alpine AS build

WORKDIR /app
ARG VITE_WATCHLIST_STANDALONE=false
ENV VITE_WATCHLIST_STANDALONE=${VITE_WATCHLIST_STANDALONE}
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_FILE=/data/data.json \
    MARKET_CACHE_FILE=/data/market-cache.json

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.ts ./server.ts
COPY --from=build /app/watchlist.seed.example.json ./watchlist.seed.json

EXPOSE 3000
CMD ["./node_modules/.bin/tsx", "server.ts"]
