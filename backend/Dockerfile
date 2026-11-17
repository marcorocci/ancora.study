FROM maven:3.9.9-eclipse-temurin-21-alpine AS build
WORKDIR /workspace/backend

COPY backend/pom.xml ./pom.xml
RUN mvn -B -q dependency:go-offline

COPY backend/src ./src
RUN mvn -B -DskipTests package

FROM eclipse-temurin:21-jre-alpine AS runtime
RUN addgroup -S ancora && adduser -S ancora -G ancora
WORKDIR /app

COPY --from=build /workspace/backend/target/ancora-backend-*.jar /app/app.jar

USER ancora
EXPOSE 8080 8081

ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", "-jar", "/app/app.jar"]
