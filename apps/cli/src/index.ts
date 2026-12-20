import * as process from 'node:process'
import { createCli } from './cli.ts'

void createCli().runMain(process.argv.slice(2))
