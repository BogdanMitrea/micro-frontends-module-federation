# One Dockerfile for every micro frontend: docker build --build-arg APP=browse-mfe ./frontend
# Each MFE is built and shipped as its own nginx container -> independently deployable.
FROM node:20.18.0-alpine AS build
ARG APP
WORKDIR /app
COPY ${APP}/package.json ./
RUN npm install --no-audit --no-fund
COPY ${APP}/ ./
RUN npm run build

FROM nginx:1.28.0-alpine
COPY nginx.static.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
