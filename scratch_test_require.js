const mockRED = {
    nodes: {
        registerType: (name, constructor, options) => {
            console.log(`Registered node: ${name}`);
        }
    }
};

try {
    console.log("Loading influx-config...");
    require('./src/nodes/config/influx-config.js')(mockRED);
    
    console.log("Loading influx-write...");
    require('./src/nodes/write/influx-write.js')(mockRED);
    
    console.log("Loading influx-query...");
    require('./src/nodes/query/influx-query.js')(mockRED);
    
    console.log("Loading influx-health...");
    require('./src/nodes/health/influx-health.js')(mockRED);
    
    console.log("Loading influx-discovery...");
    require('./src/nodes/discovery/influx-discovery.js')(mockRED);
    
    console.log("All Node-RED JS files loaded successfully!");
} catch (error) {
    console.error("Failed to load node files:", error);
}
