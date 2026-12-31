import Boom from '@hapi/boom'
import { statusCodes } from '@defra/cdp-validation-kit'
import { startImportRequestValidation } from '../helpers/deploy-migration-request-validation.js'
import { runDatabaseImport } from '../helpers/run-database-import.js'
import { isAllowedDatabaseImport } from '../helpers/is-allowed-database-import.js'
import { getScopedUser } from '../../../helpers/user/get-scoped-user.js'
import { dirname, basename } from 'path'
import userHasBreakGlass from '../../../helpers/user/user-has-break-glass.js'
import { getEntity } from '../../../helpers/portal-backend/get-entity.js'

export const startDatabaseImport = {
  options: {
    auth: {
      strategy: 'azure-oidc'
    },
    validate: {
      payload: startImportRequestValidation
    },
    payload: {
      output: 'data',
      parse: true,
      allow: 'application/json'
    }
  },
  handler: async (request, h) => {
    const { payload, snsClient, auth, logger } = request
    const { service, environment, path, target } = payload
    const entity = await getEntity(service, logger)

    if (
      !isAllowedDatabaseImport({
        userScopes: auth?.credentials?.scope ?? [],
        teamIds: entity?.teams?.map(({ teamId }) => teamId) ?? [],
        environment
      })
    ) {
      throw Boom.forbidden(
        'Insufficient permissions to start a database import'
      )
    }

    if (
      environment === 'prod' &&
      !userHasBreakGlass(auth?.credentials, entity)
    ) {
      return h
        .response({ message: 'Break-glass required' })
        .code(statusCodes.badRequest)
    }

    const bucket = `cdp-${environment}-imports`

    // Split up path
    const serviceFolder = dirname(path) === '.' ? '' : `${dirname(path)}/`
    const dataFolder = `${bucket}/${service}/${serviceFolder}`
    const fileName = `./${basename(path)}`

    const commands = []

    switch (target) {
      case 'postgres':
        commands.push(
          'export PGPASSWORD=$(aws rds generate-db-auth-token --hostname $PGHOST --port $PGPORT --region $REGION --username $PGUSER)',
          // eslint-disable-next-line no-template-curly-in-string
          'export PGDATABASE="${PGDATABASE:=$(echo "$SERVICE" | tr \'-\' \'_\')}"',
          `/usr/bin/pg_restore -d postgresql://$PGHOST/$PGDATABASE --data-only ${fileName} --single-transaction`
        )
        break

      case 'mongo': {
        const uploadedFileName = basename(path).toLowerCase()

        let importCommand

        if (uploadedFileName.endsWith('.js')) {
          importCommand = `mongosh "$MONGO_URI" --file ${fileName}`
        } else if (uploadedFileName.endsWith('.archive')) {
          importCommand = `mongorestore --uri="$MONGO_URI" --gzip --archive=${fileName} --stopOnError`
        } else {
          return h
            .response({
              message: `Unsupported Mongo import file ${uploadedFileName}`
            })
            .code(statusCodes.badRequest)
        }

        commands.push(
          'set -e',
          `MONGO_URI="mongodb://protected-mongo-01.${environment}.protected.cdp:27017,protected-mongo-02.${environment}.protected.cdp:27017,protected-mongo-03.${environment}.protected.cdp:27017/admin?authSource=\\$external&authMechanism=MONGODB-AWS&tls=true&readPreference=secondaryPreferred&tlsCAFile=./ca.crt"`,
          'ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)',
          `ASSUME_ROLE_CREDENTIALS=$(aws sts assume-role --role-arn "arn:aws:iam::$ACCOUNT_ID:role/${entity.name}" --role-session-name mongo-import --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' --output text)`,
          'AWS_ACCESS_KEY_ID=$(printf "%s\\n" "$ASSUME_ROLE_CREDENTIALS" | cut -f1)',
          'AWS_SECRET_ACCESS_KEY=$(printf "%s\\n" "$ASSUME_ROLE_CREDENTIALS" | cut -f2)',
          'AWS_SESSION_TOKEN=$(printf "%s\\n" "$ASSUME_ROLE_CREDENTIALS" | cut -f3)',
          'test -n "$AWS_ACCESS_KEY_ID" && test -n "$AWS_SECRET_ACCESS_KEY" && test -n "$AWS_SESSION_TOKEN"',
          'export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN',
          'unset ASSUME_ROLE_CREDENTIALS',
          importCommand
        )

        break
      }

      default:
        return h
          .response({ message: `Unsupported import target ${target}` })
          .code(statusCodes.badRequest)
    }

    const user = await getScopedUser(service, auth, logger)

    const importId = await runDatabaseImport({
      service,
      environment,
      path,
      user,
      dataFolder,
      target,
      commands,
      snsClient,
      logger
    })

    if (!importId) {
      return h
        .response({ message: 'Failed to send SNS message' })
        .code(statusCodes.internalError)
    }

    return h.response({ importId }).code(statusCodes.ok)
  }
}
