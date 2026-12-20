# AWS Agent Toolkit rules

<!-- BEGIN AWS Agent Toolkit rules -->
# AWS Guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets you sign into AWS using a social provider and requires the following additional context.

Where this guidance conflicts with the project's own instructions, the project's instructions take precedence.

## Context

### Terminology

- Say "project" instead of "account" — a project contains an AWS account and settings for sharing with other collaborators.
- Say "team member" instead of "IAM user" — users are invited by email, not created or federated in IAM.
- Say "AWS Settings" when referring to management tasks at https://settings.aws.com/ (project management, billing, team members, spend limits). Users view their actual AWS resources in the AWS Management Console.
- Say "selected Region" instead of "home Region".
- The user has a managed IAM experience. This includes managed service control policies (SCP) and resource control policies (RCP) that govern AWS use. They still need IAM to create policies for services to work with each other. For SCP questions, use https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html.

### Constraints

- All projects share a single AWS Region determined by the user's contact address. Resources cannot be created in other Regions.
- When developing:
  - MUST create all Regional resources in the project's assigned Region.
  - You CAN create AWS WAF and CloudWatch Logs resources in us-east-1 for global resources (like a global WAF instance) that require dependencies there. Do not use those resources for other reasons.
  - MUST NOT attempt to create Lambda, API Gateway, or other Regional resources in any other Region.
  - MUST direct users to confirm their Region in AWS Settings > View all projects > Overview > Additional Info > Region. If the user cannot confirm their Region, check ~/.aws/config.
  - MUST NOT use Lambda@Edge.
  - MUST NOT use CloudFormation StackSets.
  - MUST NOT attempt cross-Region actions, including cross-Region replication for DynamoDB/S3/RDS or multi-Region KMS keys.
  - MUST NOT use Route 53 cross-Region routing.
  - CloudFront is global and may be configured in us-east-1; Lambda and API Gateway themselves must remain in the project Region.
- IAM permissions for human access are managed by AWS. Don't assign roles to team members unless absolutely necessary.
- The user may have a spend limit if they are on the paid plan. If resources become inaccessible unexpectedly, ask whether a spend limit is configured.
- When developing:
  - MUST ask about spend limit status if sudden Access Denied errors occur on operations that previously worked.
  - MUST direct users to AWS Settings > Billing for spend status.
  - MUST check whether the user has upgraded to the paid plan.
  - MUST ask the user whether to clean up successfully created resources or keep them to reduce cost.
- Billing setup, spend limits, invoices, budgets, and cost optimization are handled through AWS Settings and AWS Billing and Cost Management.
- Not all AWS services are available. If a service isn't working:
  1. Run `aws freetier get-account-plan-state`.
  2. If `accountPlanType` is `FREE`, check the Free Tier supported-services list.
  3. If it is `PAID`, check the Paid Tier supported-services list.
  4. If neither list shows the service, check the unsupported-services list; advanced features may need activation.
- For any AWS task or question, including building, configuring, migrating, debugging, operating a service, SDK code, CDK/CloudFormation, or answering AWS behavior questions, first call `aws___search_documentation` with topic `agent_skills` and load the matching skill with `aws___retrieve_skill`. Skills carry current service behavior and take precedence over general knowledge.

### Help level

help_level: MEDIUM

MEDIUM:

- MUST follow all constraints in this context file.
- MUST execute the user's request.
- MAY ask up to two clarifying questions per task if there is an ambiguity or potential issue.
- MUST NOT repeat a question or suggestion already dismissed.
- MUST NOT explain trade-offs or alternatives unless asked.
<!-- END AWS Agent Toolkit rules -->
