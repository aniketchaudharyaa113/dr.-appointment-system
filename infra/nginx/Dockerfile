FROM nginx:1.27-alpine

COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY infra/nginx/conf.d/ /etc/nginx/conf.d/
COPY infra/nginx/25-minio-csp.sh /docker-entrypoint.d/25-minio-csp.sh
RUN chmod +x /docker-entrypoint.d/25-minio-csp.sh

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
