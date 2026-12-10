FROM python:3.12-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN useradd -m app && mkdir /data && chown app /data
USER app
ENV FLEET_DB=/data/fleet.db FLEET_KEYS_FILE=/data/.keys
VOLUME /data
CMD ["sh","-c","exec gunicorn -w 1 --threads 8 -b 0.0.0.0:${PORT:-8000} 'app:create_app()'"]
