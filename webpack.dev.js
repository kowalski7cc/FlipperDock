const base = require("./webpack.common")

module.exports = {
  ...base,
  mode: "development",
  devtool: "cheap-module-source-map"
}
