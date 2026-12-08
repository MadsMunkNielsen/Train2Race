FROM node:22-alpine
WORKDIR /srv
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY scripts ./scripts
COPY tsconfig.json ./
# Embedded Postgres keeps its files here when DATABASE_URL is not set.
ENV DATA_DIR=/data/pg
VOLUME /data
EXPOSE 8787
CMD ["npx", "tsx", "src/index.ts"]
