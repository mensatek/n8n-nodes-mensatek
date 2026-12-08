# n8n-nodes-mensatek

This is an n8n community node. It lets you use [Mensatek](https://www.mensatek.com) in your n8n workflows: send SMS, certified SMS, WhatsApp messages, email and certified email, and start workflows when a message changes status or someone replies.

[Installation](#installation) · [Operations](#operations) · [Credentials](#credentials) · [Usage](#usage) · [Resources](#resources)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation. The package name is `n8n-nodes-mensatek`.

## Operations

**Mensatek node**

| Resource | Operations |
|---|---|
| SMS | Send, Send Certified |
| WhatsApp | Send Template, Send Text, Get Many Templates |
| Email | Send, Send Certified, Get Many Templates |
| Send Result | Get |
| Automation | Start, Get Execution, Get Many |
| Unsubscribe | Get Many |
| Account | Get |

Each execution sends one message per input item.

**Automation** starts an automation of your Mensatek account that begins with the API ENTRY block, with the data of one person or case: choose it from the list and add its fields under Variables. Get Execution tells how it is going, or how it ended. What the automation sends is charged to the account, not to the daily limit of the connection.

**Mensatek Trigger node**

| Event | When it fires |
|---|---|
| Message Status Changed | A message sent with this connection is delivered, opened, fails, and so on |
| Message Received | Someone sends an SMS or a WhatsApp message to your account |

## Credentials

You need a Mensatek account and an n8n connection in it:

1. Sign in at [mensatek.com/clientes](https://www.mensatek.com/clientes).
2. Go to **Your data > Security > Connections with other tools** (*Tus datos > Seguridad > Conexiones con otras herramientas*).
3. Create the n8n connection and choose how many credits it can spend per day.
4. Copy the **user** and the **key** into the **Mensatek API** credential in n8n. The key is shown only once.

If your account only allows access from some countries or IP addresses, turn on the permission of the connection on the same page. It lets this connection in from n8n Cloud and changes nothing else. If you run n8n on your own server, add its IP address to the allowed IPs of your account instead.

## Usage

**Send an SMS when a form is submitted.** Connect a trigger to a Mensatek node, choose **SMS > Send**, and map the phone number to **To**. Write it in international format, for example `34600000000`. **From** must be a sender validated in your account.

**Update your CRM when a message is delivered.** Add a **Mensatek Trigger** with the event **Message Status Changed**, and use the same credential as the node that sends. A connection only receives the statuses of the messages it sent. The optional **Reference** you give to a message comes back in the event, so you can match it with your own records.

**Answer a reply.** Add a **Mensatek Trigger** with the event **Message Received**. It covers the whole account.

The trigger needs a public `https` address. n8n Cloud has one. If you run n8n yourself, set the `WEBHOOK_URL` environment variable of your n8n instance.

Every event is signed: the trigger checks the `X-Signature-256` header against the secret of its subscription and rejects anything else.

What a connection sends appears in the results of your Mensatek account like any other send, with a reference that starts with `CONX-N8N-`.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Mensatek](https://www.mensatek.com)

## Version history

### 0.1.0

First version.
