FROM node:24.22.3-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# No .git here: Husky's prepare has no hooks to install.
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:24.22.3-trixie-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
# No install script is needed at runtime, and Husky's prepare would fail without devDependencies.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
# Migrations run from dist (tsx is a devDependency). exec makes Node PID 1, so it receives SIGTERM itself.
CMD ["sh", "-c", "node dist/data/run-migrations.js run && exec node dist/app.js"]
