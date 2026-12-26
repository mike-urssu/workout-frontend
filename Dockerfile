# The web version: the app exported as static files, served by nginx.
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# expo-env.d.ts is not in git: Expo writes it when the app starts. The type check needs it to know .css imports.
RUN echo "/// <reference types=\"expo/types\" />" > expo-env.d.ts
RUN npx tsc --noEmit && npm test -- --ci
# Calls the API at its default address (src/api/client.ts), like the app.
RUN npx expo export --platform web

FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
