FROM python:3.13-slim-bookworm

RUN pip install --no-cache-dir "psycopg[binary]==3.2.*"

COPY app.py /app/app.py
WORKDIR /app

# read_only 로 띄우므로 쓰기는 /tmp 에만 합니다.
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

EXPOSE 8000
CMD ["python", "-B", "/app/app.py"]
