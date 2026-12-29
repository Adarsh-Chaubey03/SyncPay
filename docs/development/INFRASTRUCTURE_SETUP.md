# Infrastructure Setup

Docker Compose defines MongoDB and Redis for development.

MongoDB uses a persistent volume and a single-node replica set. The initialization service executes `rs.initiate` once the MongoDB health check passes. Redis uses an append-only data file and a persistent volume.

Both development ports are bound to `127.0.0.1`. The configuration is not a production deployment and does not define authentication or secret management.
