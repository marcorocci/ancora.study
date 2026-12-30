# syntax=docker/dockerfile:1
FROM maven:3.9.9-eclipse-temurin-21-noble AS build
WORKDIR /workspace/backend

COPY backend/pom.xml ./pom.xml
COPY backend/src ./src
RUN --mount=type=cache,id=ancora-m2,target=/root/.m2,sharing=locked \
    mvn -B -Dmaven.test.skip=true \
        -Daether.connector.http.retryHandler.count=5 \
        -Daether.connector.http.connectionMaxTtl=60 \
        package

FROM eclipse-temurin:21-jre-noble AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        qpdf pandoc pandoc-data ffmpeg wget ca-certificates \
        ocrmypdf tesseract-ocr tesseract-ocr-ita tesseract-ocr-eng \
        tesseract-ocr-fra tesseract-ocr-deu tesseract-ocr-spa \
        tesseract-ocr-hrv tesseract-ocr-srp-latn \
        tesseract-ocr-script-latn tesseract-ocr-script-cyrl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system ancora \
    && useradd --system --gid ancora --create-home ancora
WORKDIR /app

COPY --from=build /workspace/backend/target/ancora-backend-*.jar /app/app.jar

USER ancora
EXPOSE 8080 8081

ENTRYPOINT ["java", "-Djava.awt.headless=true", "-XX:MaxRAMPercentage=75.0", "-jar", "/app/app.jar"]
