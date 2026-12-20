# AWS Migration (ECS/Fargate recommended)

ECS/Fargate is recommended over App Runner because this app uses SQLite on a persistent mounted `/data` volume.

## 1. Prepare AWS

- Use one AWS region consistently.
- Create an ECR private repository.
- Create an ECS cluster.
- Create an Application Load Balancer and target group for port 3000.
- Create or use private subnets and security groups.
- Create an EFS file system with a mount target in each private subnet.
- Create an EFS access point and configure its POSIX permissions for the task.

## 2. Build and push

Run from this directory:

```text
docker build -t imobilepay .
aws ecr get-login-password --region <region> | docker login --username AWS --password-stdin <account-id>.dkr.ecr.<region>.amazonaws.com
docker tag imobilepay:latest <account-id>.dkr.ecr.<region>.amazonaws.com/imobilepay:latest
docker push <account-id>.dkr.ecr.<region>.amazonaws.com/imobilepay:latest
```

The project needs Docker available locally. It is not present in this environment.

## 3. ECS task

Create an ECS task definition for Fargate:

- Image: the ECR image URI
- Container port: 3000
- Environment:
  - `DEMO_PORT=3000`
  - `DEMO_DB=/data/imobile.db`
- Mount `/data` from EFS
- Task CPU/memory appropriate for the app
- Execution role: ECR pull and CloudWatch Logs
- Task role: only permissions the app needs (none currently known)
- Logging: awslogs

The Docker entrypoint seeds `/data/imobile.db` only when it does not exist.

## 4. Service and network

- Launch type: Fargate
- Desired task count: 1 for SQLite
- Do not run multiple SQLite-writing tasks against the same EFS database.
- Attach the ALB target group on port 3000.
- Allow ALB-to-task traffic on port 3000.
- Allow task-to-EFS NFS traffic on port 2049.
- Health check: `/health` if the ALB/ECS health check supports HTTP.
- Prefer HTTPS at the ALB with ACM and an HTTPS listener.

## 5. Cutover

1. Deploy and test the AWS environment.
2. Confirm database/WAL recovery and branding.
3. Stop or restrict the InstaCloud service.
4. Update DNS to AWS.
5. Keep the final InstaCloud snapshot and database backup for rollback.
6. Monitor application logs and `/health`.

## Important caveats

- App Runner does not provide the same persistent EFS mount model used here.
- If SQLite WAL or concurrent task behavior is problematic, migrate to Amazon RDS (PostgreSQL) rather than scaling multiple ECS tasks on one SQLite file.
- The runtime data was captured from an active SQLite instance. Back it up and validate integrity before cutover.
- No InstaCloud secret names are configured in the inspected project, but AWS Secrets Manager/SSM parameters should be used if application secrets are later introduced.
- Test scripts reference a missing `tests/` directory and should be corrected or restored before CI.

