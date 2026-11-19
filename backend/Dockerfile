FROM maven:3.9.9-eclipse-temurin-21-noble AS build
WORKDIR /workspace/backend

COPY backend/pom.xml ./pom.xml
RUN mvn -B -q dependency:go-offline

COPY backend/src ./src
RUN mvn -B -DskipTests package

FROM eclipse-temurin:21-jre-noble AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends qpdf pandoc pandoc-data ffmpeg wget ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system ancora \
    && useradd --system --gid ancora --create-home ancora
WORKDIR /app

COPY --from=build /workspace/backend/target/ancora-backend-*.jar /app/app.jar

USER ancora
EXPOSE 8080 8081

ENTRYPOINT ["java", "-Djava.awt.headless=true", "-XX:MaxRAMPercentage=75.0", "-jar", "/app/app.jar"]
