# ============================================================
# WavyGo Frontend — Production Dockerfile (Multi-Stage)
# ============================================================

# ---- Stage 1: Build React App ----
FROM node:20-alpine AS builder

WORKDIR /app

# Copy dependency manifests first for layer caching
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

# Copy source & build
COPY src/ src/
COPY public/ public/
COPY index.html vite.config.js ./

ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

RUN npm run build


# ---- Stage 2: Production Nginx ----
FROM nginx:1.27-alpine AS runtime

LABEL maintainer="WavyGo Engineering <garv@wavygo.in>" \
      org.opencontainers.image.title="wavygo-frontend" \
      org.opencontainers.image.description="WavyGo Vendor Workspace — React SPA"

# Remove default config
RUN rm -f /etc/nginx/conf.d/default.conf

# Copy hardened Nginx configuration
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Copy built assets
COPY --from=builder /app/dist /usr/share/nginx/html

# Ensure correct permissions for nginx cache/pid dirs
RUN chown -R nginx:nginx /usr/share/nginx/html \
    && chmod -R 755 /usr/share/nginx/html \
    && chown -R nginx:nginx /var/cache/nginx \
    && chown -R nginx:nginx /var/log/nginx \
    && touch /var/run/nginx.pid \
    && chown -R nginx:nginx /var/run/nginx.pid

# Run as non-root
USER nginx

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -qO- http://localhost/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
