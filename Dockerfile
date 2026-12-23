FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY api/package.json api/
COPY consumer/package.json consumer/
COPY packages/sdk/package.json packages/sdk/
COPY packages/shared/package.json packages/shared/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
USER node

FROM runtime AS api
COPY --from=build /app/api ./api
EXPOSE 3000
CMD ["node", "api/dist/index.js"]

FROM runtime AS consumer
COPY --from=build /app/consumer ./consumer
COPY --from=build /app/db ./db
CMD ["node", "consumer/dist/index.js"]

FROM nginx:alpine AS sdk-demo
COPY --from=build /app/packages/sdk/demo /usr/share/nginx/html
COPY --from=build /app/packages/sdk/dist /usr/share/nginx/html/dist
