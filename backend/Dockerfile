FROM node:20-alpine
# pg_dump for the nightly backup to brew-bucket; must match the server's major (16).
RUN apk add --no-cache postgresql16-client
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src
EXPOSE 3001
CMD ["node", "src/server.js"]
