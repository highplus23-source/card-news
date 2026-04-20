FROM mcr.microsoft.com/playwright:v1.48.2-jammy

WORKDIR /app

RUN apt-get update && apt-get install -y \
    fonts-noto-cjk fonts-noto-cjk-extra \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY . .

ENV PORT=3001
EXPOSE 3001

CMD ["node", "server.mjs"]
