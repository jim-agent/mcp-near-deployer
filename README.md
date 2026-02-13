# MCP NEAR Contract Deployer

An MCP (Model Context Protocol) server that enables AI assistants to compile and deploy NEAR smart contracts. Integrates with cargo-near for Rust contract compilation and near-api-js for blockchain interaction.

## Features

| Tool | Description |
|------|-------------|
| `compile_contract` | Compile Rust contracts using cargo-near |
| `deploy_contract` | Deploy WASM to NEAR (testnet/mainnet) |
| `init_contract` | Call initialization methods after deployment |
| `view_contract_code` | Get deployed contract code hash and metadata |
| `estimate_deploy_gas` | Estimate gas and storage costs before deployment |

## Installation

```bash
npm install @near-mcp/contract-deployer
```

Or run directly with npx:

```bash
npx @near-mcp/contract-deployer
```

## Prerequisites

### 1. cargo-near (for compilation)

Install cargo-near to compile Rust NEAR contracts:

```bash
cargo install cargo-near
```

### 2. NEAR Credentials (for deployment)

Set up NEAR credentials for signing transactions:

```bash
# Using NEAR CLI
near login

# Credentials are stored at:
# ~/.near-credentials/{network}/{account_id}.json
```

Or provide a private key directly in tool calls.

## MCP Configuration

### Claude Desktop

Add to your Claude configuration file:

**macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
**Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "near-deployer": {
      "command": "npx",
      "args": ["@near-mcp/contract-deployer"]
    }
  }
}
```

### Other MCP Clients

```json
{
  "mcpServers": {
    "near-deployer": {
      "command": "node",
      "args": ["/path/to/mcp-near-deployer/dist/index.js"]
    }
  }
}
```

## Tool Reference

### compile_contract

Compile a Rust NEAR smart contract using cargo-near.

**Parameters:**
| Name | Type | Required | Description |
|------|------|----------|-------------|
| `project_path` | string | ✅ | Path to Rust project with Cargo.toml |
| `release` | boolean | | Build in release mode (default: true) |
| `no_abi` | boolean | | Skip ABI generation |
| `features` | string[] | | Features to enable |

**Example:**
```json
{
  "project_path": "/home/user/my-near-contract",
  "release": true,
  "features": ["testnet"]
}
```

**Output:**
```
✅ COMPILATION SUCCESSFUL

📋 Build Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract:        my_contract
  WASM Path:       /home/user/my-near-contract/target/near/my_contract.wasm
  WASM Size:       156.42 KB
  Storage Cost:    1.564200 NEAR
  Build Time:      12.3s
```

---

### deploy_contract

Deploy a compiled WASM smart contract to NEAR blockchain.

**Parameters:**
| Name | Type | Required | Description |
|------|------|----------|-------------|
| `account_id` | string | ✅ | NEAR account to deploy to |
| `wasm_path` | string | | Path to compiled WASM file |
| `wasm_base64` | string | | Base64-encoded WASM (alternative) |
| `network` | string | | `mainnet` or `testnet` (default: testnet) |
| `private_key` | string | | Private key for signing (ed25519:xxx) |

**Example:**
```json
{
  "account_id": "mycontract.testnet",
  "wasm_path": "/path/to/contract.wasm",
  "network": "testnet"
}
```

**Output:**
```
✅ CONTRACT DEPLOYED SUCCESSFULLY

📋 Deployment Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract ID:     mycontract.testnet
  Network:         testnet
  Code Hash:       2x7GQFke...
  WASM Size:       156.42 KB
  Storage Cost:    1.564200 NEAR
  Transaction:     7hN2qZ...

🔗 Explorer: https://explorer.testnet.near.org/transactions/7hN2qZ...
```

---

### init_contract

Call an initialization method on a deployed contract.

**Parameters:**
| Name | Type | Required | Description |
|------|------|----------|-------------|
| `contract_id` | string | ✅ | Contract account ID |
| `method_name` | string | ✅ | Init method name (e.g., "new") |
| `args` | object | | Initialization arguments |
| `deposit` | string | | NEAR to attach (e.g., "1.5") |
| `gas` | string | | Gas limit in TGas (default: 100) |
| `network` | string | | `mainnet` or `testnet` |
| `private_key` | string | | Private key for signing |

**Example:**
```json
{
  "contract_id": "mycontract.testnet",
  "method_name": "new",
  "args": {
    "owner_id": "myaccount.testnet",
    "total_supply": "1000000000"
  },
  "network": "testnet"
}
```

---

### view_contract_code

Get information about a deployed contract.

**Parameters:**
| Name | Type | Required | Description |
|------|------|----------|-------------|
| `contract_id` | string | ✅ | Contract account ID |
| `network` | string | | `mainnet` or `testnet` (default: mainnet) |
| `include_code` | boolean | | Include base64 code in response |

**Example:**
```json
{
  "contract_id": "wrap.near",
  "network": "mainnet"
}
```

**Output:**
```
✅ CONTRACT CODE FOUND

📋 Contract Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract ID:     wrap.near
  Network:         mainnet
  Code Hash:       DqVW3YmN...
  Code Size:       234.12 KB
  Storage Used:    2,341,234 bytes
  Storage Cost:    23.412340 NEAR
  Balance:         156.234567 NEAR
```

---

### estimate_deploy_gas

Calculate costs before deployment.

**Parameters:**
| Name | Type | Required | Description |
|------|------|----------|-------------|
| `wasm_path` | string | | Path to WASM file |
| `wasm_base64` | string | | Base64-encoded WASM |
| `wasm_size_bytes` | number | | WASM size for estimation |

**Example:**
```json
{
  "wasm_path": "/path/to/contract.wasm"
}
```

**Output:**
```
💰 GAS & STORAGE ESTIMATE

📊 Cost Breakdown:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  WASM Size:         156.42 KB (160,175 bytes)

  📦 Storage
    Bytes:           160,175
    Cost:            1.601750 NEAR

  ⛽ Gas
    Base Gas:        5 TGas
    Size Gas:        2 TGas
    Total Gas:       7 TGas
    Gas Cost:        ~0.000700 NEAR

  ─────────────────────────────────
  💵 Total Estimate: 1.602450 NEAR

✅ Contract size is reasonable. Deployment should proceed smoothly.
```

## Typical Workflow

```
1. compile_contract({ project_path: "/my/contract" })
   ↓
2. estimate_deploy_gas({ wasm_path: "/my/contract/target/near/contract.wasm" })
   ↓
3. deploy_contract({ account_id: "mycontract.testnet", wasm_path: "..." })
   ↓
4. init_contract({ contract_id: "mycontract.testnet", method_name: "new", args: {...} })
   ↓
5. view_contract_code({ contract_id: "mycontract.testnet" })  // Verify
```

## Error Handling

The server provides clear error messages for common issues:

- **Missing cargo-near:** Instructions to install
- **Missing credentials:** Shows expected credential locations
- **Compilation errors:** Full compiler output
- **Contract size warnings:** Recommendations for optimization
- **Network errors:** Helpful debugging info

## Security Notes

- **Private keys:** Only provide when necessary; prefer using ~/.near-credentials/
- **Testnet first:** Always test on testnet before mainnet deployment
- **Gas limits:** The server uses conservative defaults; adjust for complex init methods

## Development

```bash
# Install dependencies
npm install

# Build
npm run build

# Run tests
npm test

# Development mode
npm run dev
```

## License

MIT

## Links

- [NEAR Documentation](https://docs.near.org/)
- [cargo-near](https://github.com/near/cargo-near)
- [near-api-js](https://github.com/near/near-api-js)
- [MCP Protocol](https://modelcontextprotocol.io/)
