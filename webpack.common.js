const path = require("path")

module.exports = {
  entry: {
    background: "./src/background.ts",
    app: "./src/app.ts",
    popup: "./src/popup.ts",
    offscreen: "./src/offscreen.ts",
    mfkey: "./src/workers/mfkey.js"
  },
  output: {
    path: path.resolve(__dirname, "dist"),
    filename: "[name].js",
    clean: true,
    environment: {
      globalThis: true
    }
  },
  resolve: {
    extensions: [".ts", ".js", ".json"]
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        use: "ts-loader",
        exclude: /node_modules/
      }
    ]
  },
  optimization: {
    splitChunks: false
  },
  performance: {
    hints: false
  }
}
