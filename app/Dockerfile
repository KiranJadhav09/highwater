FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run check && npm run build

# Node runs the TypeScript service directly, so the final image needs no packages.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY package.json ./
COPY server ./server
COPY --from=build /app/dist ./dist
USER 1000
EXPOSE 8080
CMD ["node", "server/main.ts"]
