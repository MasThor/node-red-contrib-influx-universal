class CredentialManager {
    constructor(node) {
        this.node = node;
    }

    getCredentials() {
        // Retrieves from Node-RED credential store
        return this.node.credentials || {};
    }
}

module.exports = CredentialManager;
